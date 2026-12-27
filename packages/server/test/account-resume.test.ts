import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  DisconnectSocialAccount,
  PauseSocialAccount,
  pealRpcExpose,
} from "@peal/domain";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { followAccountPause } from "../src/billing/AccountLimit.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { startMemoryServer } from "./support/memory-server.ts";

type Store = OperationalStore["Service"];

const testWorkspaceId = WorkspaceId.make("ws_resume");
const owner = "usr_owner";
const headers = { authorization: "Bearer owner" };

const account = (index: number) => SocialAccountId.make(`sa_resume_${String(index)}`);

/** A Free workspace, which covers 3 accounts, with the first `active` of `count` accounts active. */
const startWithAccounts = (
  input: { readonly active: number; readonly count: number },
  override: (inner: Store) => Partial<Store> = () => ({}),
) =>
  Effect.gen(function* () {
    const server = yield* startMemoryServer({
      runtime: { manual: true },
      storeLayer: Layer.effect(
        OperationalStore,
        Effect.map(OperationalStore, (inner) => ({ ...inner, ...override(inner) })),
      ).pipe(Layer.provide(OperationalStoreMemory)),
    });
    yield* server.signIn("person", owner);
    yield* server.signIn("owner", owner, { id: testWorkspaceId, role: "owner" });
    yield* server.signIn("editor", "usr_editor", { id: testWorkspaceId, role: "editor" });
    yield* server.createWorkspace("person", {
      id: testWorkspaceId,
      name: "Resume",
      ownerId: owner,
    });
    yield* server.store.upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      tier: "free",
      workspaceId: testWorkspaceId,
    });
    const system = yield* server.auth.internalSystemHeaders("test");
    const pause = (index: number) =>
      server.peal.PauseSocialAccount(
        new PauseSocialAccount({ socialAccountId: account(index), workspaceId: testWorkspaceId }),
        { headers: system },
      );

    for (let index = 0; index < input.count; index += 1) {
      yield* server.store.saveEncryptedToken({
        accessTokenCiphertext: "synthetic",
        accountKind: "social",
        accountRefId: account(index),
        expiresAtMs: null,
        externalAccountId: `ext_${String(index)}`,
        handle: "@northstar",
        loginCustomerId: null,
        platform: "bluesky",
        refreshTokenCiphertext: null,
        scopes: "",
        serviceUrl: null,
        workspaceId: testWorkspaceId,
        xAnalyticsOptIn: false,
      });
      yield* server.peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          displayName: "Northstar",
          externalAccountId: `ext_${String(index)}`,
          handle: "@northstar",
          loginKind: null,
          platform: "bluesky",
          socialAccountId: account(index),
          tokenExpiresAt: null,
          vaultRef: `vault:${String(index)}`,
          workspaceId: testWorkspaceId,
        }),
        { headers: system },
      );
      if (index >= input.active) {
        const { version } = yield* pause(index);
        yield* followAccountPause(server.store, {
          paused: true,
          socialAccountId: account(index),
          version,
          workspaceId: testWorkspaceId,
        });
      }
    }

    return {
      ...server,
      /** The active accounts, as publishing sees them and as the owner sees them. */
      active: Effect.gen(function* () {
        yield* server.runtime.control.drain;
        const tokens = yield* server.store.listWorkspaceTokens(testWorkspaceId, "social");
        const view = yield* server.peal.WorkspaceConnections.get(testWorkspaceId, { headers });

        return {
          publishing: tokens
            .filter((token) => token.paused !== true)
            .map((token) => token.accountRefId)
            .toSorted(),
          shown: Object.entries(view?.connections ?? {})
            .filter(([, connection]) => connection.paused !== true)
            .map(([id]) => id)
            .toSorted(),
        };
      }),
      pause,
      resume: (index: number, token = "owner") =>
        server.send(token, "ResumeSocialAccount", {
          socialAccountId: account(index),
          workspaceId: testWorkspaceId,
        }),
    };
  });

describe("resuming a paused account", () => {
  it.live("lets accounts resumed at the same time take only the places left", () =>
    Effect.gen(function* () {
      const server = yield* startWithAccounts({ active: 2, count: 6 });
      const replies = yield* Effect.forEach([2, 3, 4, 5], (index) => server.resume(index), {
        concurrency: "unbounded",
      });

      const statuses = replies.map(({ status }) => status);
      expect(statuses.toSorted((left, right) => left - right)).toStrictEqual([200, 422, 422, 422]);
      expect(replies.find(({ status }) => status === 422)?.text).toContain(
        "Plan limit reached (3 connected social accounts)",
      );
      const { publishing, shown } = yield* server.active;
      expect(publishing).toHaveLength(3);
      expect(shown).toStrictEqual(publishing);
    }).pipe(Effect.scoped),
  );

  it.live("finishes a resume whose first sync failed when the owner sends it again", () => {
    let failing = true;

    return Effect.gen(function* () {
      const server = yield* startWithAccounts({ active: 1, count: 2 }, (inner) => ({
        resumeToken: ({ workspaceId, accountRefId, maxAccounts }) =>
          Effect.suspend(() =>
            failing
              ? Effect.fail(new OperationalStoreError({ reason: "synthetic" }))
              : inner.resumeToken({ workspaceId, accountRefId, maxAccounts }),
          ),
      }));

      expect((yield* server.resume(1)).status).toBe(500);
      failing = false;
      expect((yield* server.resume(1)).status).toBe(200);
      const { publishing } = yield* server.active;
      expect(publishing).toHaveLength(2);
    }).pipe(Effect.scoped);
  });

  it.live("keeps a resume when the pause before it is written late", () =>
    Effect.gen(function* () {
      const server = yield* startWithAccounts({ active: 2, count: 2 });
      const { version } = yield* server.pause(1);
      expect((yield* server.resume(1)).status).toBe(200);
      yield* followAccountPause(server.store, {
        paused: true,
        socialAccountId: account(1),
        version,
        workspaceId: testWorkspaceId,
      });

      const { publishing, shown } = yield* server.active;
      expect(publishing).toHaveLength(2);
      expect(shown).toStrictEqual(publishing);
    }).pipe(Effect.scoped),
  );

  it.live("is for owners, and members can't send the server's own pause", () =>
    Effect.gen(function* () {
      const server = yield* startWithAccounts({ active: 1, count: 2 });
      const input = { socialAccountId: account(0), workspaceId: testWorkspaceId };

      expect((yield* server.resume(1, "editor")).status).toBe(403);
      expect((yield* server.send("owner", "PauseSocialAccount", input)).status).toBe(404);
      expect(pealRpcExpose).toContain("ResumeSocialAccount");
      expect(pealRpcExpose).not.toContain("PauseSocialAccount");
      const refused = yield* server.peal
        .PauseSocialAccount(new PauseSocialAccount(input), { headers })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("Forbidden");
      const { publishing } = yield* server.active;
      expect(publishing).toStrictEqual([account(0)]);
    }).pipe(Effect.scoped),
  );

  it.live("doesn't bring back an account that was disconnected", () =>
    Effect.gen(function* () {
      const server = yield* startWithAccounts({ active: 1, count: 2 });
      yield* server.peal.DisconnectSocialAccount(
        new DisconnectSocialAccount({ socialAccountId: account(1), workspaceId: testWorkspaceId }),
        { headers },
      );

      const refused = yield* server.resume(1);
      expect(refused.status).toBe(422);
      expect(refused.text).toContain("ConnectionDisconnected");
      const tokens = yield* server.store.listWorkspaceTokens(testWorkspaceId, "social");
      expect(tokens.map((token) => token.accountRefId)).toStrictEqual([account(0)]);
    }).pipe(Effect.scoped),
  );
});
