import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Account, type AccountState } from "../src/Account/Account.aggregate.ts";
import { Admission, AdmissionLive } from "../src/Account/Admission.policy.ts";
import { AccountConnected } from "../src/Account/AdmitAccount.command.ts";
import { ClaimKey } from "../src/Account/Claim.id.ts";
import { AccountRequested } from "../src/Account/ConnectAccount.command.ts";
import { Allowance, reservationOf } from "../src/Allowance.external.ts";

// Direct redelivery regression tests for `AdmissionLive`, modeling at-least-once
// policy redelivery with Durable Object command-id receipt replay (`resent()`).
// Synthetic ids only.

const ws = WorkspaceId.make("ws-admission-synthetic");
const a1 = SocialAccountId.make("acc-admission-1");
const claim1 = ClaimKey.make("1".repeat(64));
const at = DateTime.makeUnsafe("2026-11-20T10:00:00Z");

const pendingState = (): Extract<AccountState, { readonly _tag: "Pending" }> => ({
  _tag: "Pending",
  workspaceId: ws,
  platform: "mastodon",
  login: null,
  claim: claim1,
  platformAccountId: "109876",
  handle: "@peal_example",
  displayName: "Peal Example",
  avatarUrl: null,
  label: null,
  generation: 1,
  lifetime: { _tag: "Lasting" },
  scopes: ["write:statuses"],
  signedInAt: at,
  disabled: false,
  reconnectNeeded: false,
});

const goneState = (): Extract<AccountState, { readonly _tag: "Gone" }> => ({
  _tag: "Gone",
  workspaceId: ws,
  platform: "mastodon",
  claim: claim1,
  forgotten: false,
});

const triggerOf = () => ({
  key: Account.ref(a1),
  route: undefined,
  source: Account.ref(a1),
  event: AccountRequested.make({
    workspaceId: ws,
    platform: "mastodon",
    login: null,
    claim: claim1,
    platformAccountId: "109876",
  }),
  envelope: {
    stream: `Account/${a1}`,
    seq: 1,
    at,
    id: a1,
    commandId: "connect-1",
    correlationId: "corr-1",
  },
  state: undefined,
});

/**
 * Harness that mirrors `@alchemy.run/domain` `Account` receipt replay and a
 * naive non-idempotent `Allowance` (so `Admission` itself must uphold safety
 * even if a caller/backend without receipt deduplication were hit).
 */
const harness = (initial: AccountState) => {
  let state: AccountState = initial;
  const receipts = new Map<string, ReadonlyArray<unknown>>();
  const places = new Set<string>();
  const reserveCalls: Array<string> = [];
  const releaseCalls: Array<string> = [];

  const accountLayer = Layer.mock(Account, {
    get: () => Effect.succeed(state),
    send: ((command: { readonly _tag: string }, options?: { readonly commandId?: string }) =>
      Effect.sync(() => {
        const key = options?.commandId ?? "policy:0";
        const cached = receipts.get(key);
        if (cached !== undefined) {
          return {
            stream: `Account/${a1}`,
            version: 2,
            commits: [{ stream: `Account/${a1}`, version: 2 }],
            events: cached,
            reply: undefined,
          };
        }
        let events: Array<any> = [];
        if (command._tag === "AdmitAccount" && state._tag === "Pending") {
          events = [
            AccountConnected.make({
              workspaceId: state.workspaceId,
              platform: state.platform,
              login: state.login,
              claim: state.claim,
            }),
          ];
          state = { ...state, _tag: "Connected" };
        } else if (command._tag === "RefuseAccount" && state._tag === "Pending") {
          events = [{ _tag: "AccountRefused" }];
          state = goneState();
        }
        receipts.set(key, events);
        return {
          stream: `Account/${a1}`,
          version: 2,
          commits: [{ stream: `Account/${a1}`, version: 2 }],
          events,
          reply: undefined,
        };
      })) as Account["Service"]["send"],
  });

  const allowanceLayer = Layer.mock(Allowance, {
    reserve: ({ reservation }) =>
      Effect.sync(() => {
        reserveCalls.push(reservation);
        places.add(reservation);
        return { _tag: "Reserved" as const };
      }),
    transfer: () => Effect.succeed({ _tag: "Transferred" as const }),
    release: ({ reservation }) =>
      Effect.sync(() => {
        releaseCalls.push(reservation);
        places.delete(reservation);
        return {};
      }),
  });

  const runtimeLayer = Layer.empty as Layer.Layer<
    Effect.Services<ReturnType<Admission["Service"]>>
  >;
  const layer = Layer.mergeAll(
    runtimeLayer,
    AdmissionLive.pipe(Layer.provide(Layer.mergeAll(accountLayer, allowanceLayer))),
  );

  const deliver = Effect.gen(function* () {
    const admission = yield* Admission;
    yield* admission(triggerOf() as never);
  }).pipe(Effect.provide(layer));

  return {
    deliver,
    places,
    reserveCalls,
    releaseCalls,
    setState: (next: AccountState) => {
      state = next;
    },
    disconnectAndRelease: () => {
      state = goneState();
      places.delete(reservationOf(a1));
    },
  };
};

describe("Admission policy redelivery safety", () => {
  it.effect(
    "redelivering after admit and disconnect does not re-reserve a billing place for a Gone account",
    () =>
      Effect.gen(function* () {
        const env = harness(pendingState());
        // First delivery admits the Pending account and reserves its place.
        yield* env.deliver;
        assert.strictEqual(env.places.has(reservationOf(a1)), true);
        assert.strictEqual(env.reserveCalls.length, 1);

        // The user disconnects the account (Departure releases its place).
        env.disconnectAndRelease();
        assert.strictEqual(env.places.size, 0);

        // Policy inbox row was not deleted before crash -> AccountRequested redelivers.
        yield* env.deliver;

        // Must NOT re-reserve a billing place for the Gone account.
        assert.strictEqual(env.places.size, 0);
        assert.strictEqual(env.reserveCalls.length, 1);
        assert.strictEqual(env.releaseCalls.length, 0);
      }),
  );

  it.effect(
    "redelivering after a crash between reserve and AdmitAccount releases a late reservation on a Gone account",
    () =>
      Effect.gen(function* () {
        const env = harness(goneState());
        // Simulate run 1 reserving after Departure ran, then crashing before AdmitAccount.
        env.places.add(reservationOf(a1));
        yield* env.deliver;
        assert.strictEqual(env.reserveCalls.length, 0);
        assert.deepStrictEqual(env.releaseCalls, [reservationOf(a1)]);
        assert.strictEqual(env.places.size, 0);
      }),
  );

  it.effect("redelivering while the account is still Connected keeps its billing place", () =>
    Effect.gen(function* () {
      const env = harness({ ...pendingState(), _tag: "Connected" });
      env.places.add(reservationOf(a1));
      yield* env.deliver;
      assert.strictEqual(env.reserveCalls.length, 0);
      assert.strictEqual(env.releaseCalls.length, 0);
      assert.strictEqual(env.places.has(reservationOf(a1)), true);
    }),
  );

  it.effect(
    "redelivering after admit and MoveAccount before Departure transfers does not prematurely release",
    () =>
      Effect.gen(function* () {
        const env = harness(pendingState());
        yield* env.deliver;
        assert.strictEqual(env.places.has(reservationOf(a1)), true);

        // MoveAccount sets the old account Gone while Departure has not transferred the place yet.
        env.setState(goneState());

        yield* env.deliver;
        assert.strictEqual(env.reserveCalls.length, 1);
        assert.strictEqual(env.releaseCalls.length, 0);
        assert.strictEqual(env.places.has(reservationOf(a1)), true);
      }),
  );
});
