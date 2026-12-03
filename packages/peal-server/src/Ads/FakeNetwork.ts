import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { Currency } from "peal-domain-ads/Money";
import { type Network, NetworkAccountId } from "peal-domain-ads/Network";
import type { AccountFacts, ObjectKind } from "peal-domain-ads/Placement/Network.external";
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { RefusalKind } from "peal-domain-ads/Placement/Refusal";
import type { Snapshot } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { AdStory, ListedAccount, NetworkAdapter } from "./NetworkAdapter.ts";
import { SignInFailed } from "./SignInFailed.ts";

/** What the fake answers a call: */
export type FakeAnswer =
  /** what was asked is done, and said so; */
  | { readonly _tag: "answer" }
  /** nothing was done, for the reason named, with a synthetic code; */
  | { readonly _tag: "refuse"; readonly kind: RefusalKind; readonly code?: string }
  /** nothing was done, for now; */
  | { readonly _tag: "unavailable" }
  /** the token was refused; */
  | { readonly _tag: "tokenRejected" }
  /** the answer was lost: a write was carried out when `acted`, a read says nothing; */
  | { readonly _tag: "lose"; readonly acted: boolean }
  /** a lookup (`find`, `isRunning`) cannot tell. */
  | { readonly _tag: "unknown" };

export type FakeOp = "describe" | "create" | "find" | "setRunning" | "isRunning" | "read";

/** One call the fake took, ids and states only. */
export interface FakeCall {
  readonly op: FakeOp;
  readonly networkAccountId: NetworkAccountId;
  /** The object a call made, looked up or turned on or off. */
  readonly object: ObjectKind | null;
  readonly running: boolean | null;
}

/** Which calls a rule answers: any field left out matches every call. */
export type FakeMatch = Partial<Pick<FakeCall, "op" | "object" | "running">>;

/** An object a boost made at the fake network. */
export interface FakeObject {
  readonly networkAccountId: NetworkAccountId;
  readonly boostId: BoostId;
  readonly object: ObjectKind;
  readonly objectId: string;
  readonly running: boolean;
}

/**
 * A network in memory, for tests and the local entry: it keeps the
 * objects boosts make, answers as it is told, and counts every call. By
 * default it answers everything, and describes every account as active, in
 * euros, with no cap of its own. `next` queues an answer for the next
 * calls that match (the spending call is `{ op: "setRunning", object:
 * "campaign", running: true }`), consumed in order; `set` changes the
 * answer of every other call. Synthetic ids only.
 */
export class FakeNetwork extends Context.Service<
  FakeNetwork,
  {
    readonly set: (answer: FakeAnswer) => Effect.Effect<void>;
    readonly next: (match: FakeMatch, answer: FakeAnswer, times?: number) => Effect.Effect<void>;
    readonly describeAs: (
      networkAccountId: NetworkAccountId,
      facts: AccountFacts,
    ) => Effect.Effect<void>;
    readonly readsAs: (
      networkAccountId: NetworkAccountId,
      snapshot: Snapshot,
    ) => Effect.Effect<void>;
    readonly adStoriesAs: (
      networkAccountId: NetworkAccountId,
      stories: ReadonlyArray<AdStory>,
    ) => Effect.Effect<void>;
    /** What a sign-in's token reaches from now on; by default one active account, `meta:2001` or `google:2001`. */
    readonly listsAs: (accounts: ReadonlyArray<ListedAccount>) => Effect.Effect<void>;
    readonly calls: Effect.Effect<ReadonlyArray<FakeCall>>;
    readonly objects: Effect.Effect<ReadonlyArray<FakeObject>>;
    /** The tokens calls carried, to prove each used its own workspace's connection. Only a test reads them. */
    readonly tokens: Effect.Effect<ReadonlyArray<string>>;
    readonly adapter: (network: Network) => NetworkAdapter;
  }
>()("Peal/Ads/FakeNetwork") {}

type Reads = NetworkRefused | NetworkUnavailable | TokenRejected;
type Writes = Reads | OutcomeUnknown;

const defaultFacts: AccountFacts = {
  currency: Currency.make("EUR"),
  status: "active",
  spendCap: null,
  amountSpent: null,
};

export const FakeNetworkLive = Layer.sync(FakeNetwork, () => {
  let answer: FakeAnswer = { _tag: "answer" };
  const rules: Array<{ readonly match: FakeMatch; readonly answer: FakeAnswer }> = [];
  const calls: Array<FakeCall> = [];
  const tokens: Array<string> = [];
  const objects = new Map<string, FakeObject>();
  const facts = new Map<string, AccountFacts>();
  const snapshots = new Map<string, Snapshot>();
  const stories = new Map<string, ReadonlyArray<AdStory>>();
  let listing: ReadonlyArray<ListedAccount> | undefined;
  let made = 0;

  const take = (call: FakeCall, token: Redacted.Redacted<string>): FakeAnswer => {
    calls.push(call);
    tokens.push(Redacted.value(token));
    const index = rules.findIndex(
      ({ match }) =>
        (match.op === undefined || match.op === call.op) &&
        (match.object === undefined || match.object === call.object) &&
        (match.running === undefined || match.running === call.running),
    );
    if (index === -1) return answer;
    const [rule] = rules.splice(index, 1);
    return rule?.answer ?? answer;
  };

  // Every answer that is not a success, as the model's errors; `lose` is the caller's.
  const refusal = (given: FakeAnswer): Effect.Effect<never, Reads> | undefined =>
    given._tag === "refuse"
      ? Effect.fail(NetworkRefused.make({ kind: given.kind, code: given.code ?? "synthetic" }))
      : given._tag === "unavailable"
        ? Effect.fail(
            NetworkUnavailable.make({ code: "synthetic-unavailable", retryAfterMillis: null }),
          )
        : given._tag === "tokenRejected"
          ? Effect.fail(TokenRejected.make())
          : undefined;

  const lostRead: Effect.Effect<never, Reads> = Effect.fail(
    NetworkUnavailable.make({ code: "noAnswer", retryAfterMillis: null }),
  );
  const objectById = (objectId: string) =>
    [...objects.values()].find((each) => each.objectId === objectId);
  const keyOf = (account: string, boostId: string, object: ObjectKind) =>
    `${account}/${boostId}/${object}`;

  const adapter = (network: Network): NetworkAdapter => ({
    network,
    describe: (reach) =>
      Effect.suspend((): Effect.Effect<AccountFacts, Reads> => {
        const given = take(
          { op: "describe", networkAccountId: reach.networkAccountId, object: null, running: null },
          reach.token,
        );
        if (given._tag === "lose") return lostRead;
        return refusal(given) ?? Effect.succeed(facts.get(reach.networkAccountId) ?? defaultFacts);
      }),
    create: (reach) =>
      Effect.suspend((): Effect.Effect<{ readonly objectId: string }, Writes> => {
        const given = take(
          {
            op: "create",
            networkAccountId: reach.networkAccountId,
            object: reach.object,
            running: null,
          },
          reach.token,
        );
        const refused = refusal(given);
        if (refused !== undefined) return refused;
        if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
        made += 1;
        const objectId = `fake-${reach.object}-${made}`;
        objects.set(keyOf(reach.networkAccountId, reach.boostId, reach.object), {
          networkAccountId: reach.networkAccountId,
          boostId: reach.boostId,
          object: reach.object,
          objectId,
          running: false,
        });
        return given._tag === "lose"
          ? Effect.fail(OutcomeUnknown.make())
          : Effect.succeed({ objectId });
      }),
    find: (reach) =>
      Effect.suspend((): ReturnType<NetworkAdapter["find"]> => {
        const given = take(
          {
            op: "find",
            networkAccountId: reach.networkAccountId,
            object: reach.object,
            running: null,
          },
          reach.token,
        );
        if (given._tag === "lose") return lostRead;
        if (given._tag === "unknown") return Effect.succeed({ _tag: "Unknown" as const });
        const refused = refusal(given);
        if (refused !== undefined) return refused;
        const found = objects.get(keyOf(reach.networkAccountId, reach.boostId, reach.object));
        return Effect.succeed(
          found === undefined
            ? { _tag: "Absent" as const }
            : { _tag: "Found" as const, objectId: found.objectId },
        );
      }),
    setRunning: (reach) =>
      Effect.suspend((): Effect.Effect<void, Writes> => {
        const target = objectById(reach.objectId);
        const given = take(
          {
            op: "setRunning",
            networkAccountId: reach.networkAccountId,
            object: target?.object ?? null,
            running: reach.running,
          },
          reach.token,
        );
        const refused = refusal(given);
        if (refused !== undefined) return refused;
        if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
        if (target === undefined)
          return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
        objects.set(keyOf(target.networkAccountId, target.boostId, target.object), {
          ...target,
          running: reach.running,
        });
        return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
      }),
    isRunning: (reach) =>
      Effect.suspend((): ReturnType<NetworkAdapter["isRunning"]> => {
        const target = objectById(reach.objectId);
        const given = take(
          {
            op: "isRunning",
            networkAccountId: reach.networkAccountId,
            object: target?.object ?? null,
            running: null,
          },
          reach.token,
        );
        if (given._tag === "lose") return lostRead;
        if (given._tag === "unknown" || target === undefined)
          return Effect.succeed({ _tag: "Unknown" as const });
        const refused = refusal(given);
        if (refused !== undefined) return refused;
        return Effect.succeed({ _tag: "Found" as const, running: target.running });
      }),
    // The sign-in: a code `refused` is refused; any other is traded for a synthetic token naming it.
    signIn: {
      authorizationUrl: ({ state, codeChallenge, redirectUri }) =>
        `https://${network}.fake.invalid/authorize?${new URLSearchParams({ state, code_challenge: codeChallenge, redirect_uri: redirectUri }).toString()}`,
      exchange: ({ code }) =>
        code === "refused"
          ? Effect.fail(SignInFailed.make({ reason: "refused" }))
          : Effect.succeed({
              person: `person-of-${code}`,
              token: Redacted.make(`synthetic-token-${code}`),
            }),
      accounts: () =>
        Effect.succeed({
          accounts: listing ?? [
            {
              networkAccountId: NetworkAccountId.make(`${network}:2001`),
              name: "Synthetic ad account",
              currency: Currency.make("EUR"),
              timeZone: TimeZone.make("Europe/Paris"),
              status: "active",
            },
          ],
          complete: true,
        }),
    },
    read: (reach) =>
      Effect.suspend((): Effect.Effect<Snapshot, Reads> => {
        const given = take(
          { op: "read", networkAccountId: reach.networkAccountId, object: null, running: null },
          reach.token,
        );
        if (given._tag === "lose") return lostRead;
        const refused = refusal(given);
        if (refused !== undefined) return refused;
        return Effect.succeed(
          snapshots.get(reach.networkAccountId) ?? { campaigns: [], days: [], complete: true },
        );
      }),
    adStories: (reach) => Effect.sync(() => stories.get(reach.networkAccountId) ?? []),
    adStory: (reach) =>
      Effect.sync(
        () =>
          (stories.get(reach.networkAccountId) ?? []).find((each) => each.adId === reach.adId) ??
          null,
      ),
  });

  return FakeNetwork.of({
    set: (given) => Effect.sync(() => void (answer = given)),
    next: (match, given, times = 1) =>
      Effect.sync(() => {
        for (let n = 0; n < times; n += 1) rules.push({ match, answer: given });
      }),
    describeAs: (networkAccountId, given) =>
      Effect.sync(() => void facts.set(networkAccountId, given)),
    readsAs: (networkAccountId, snapshot) =>
      Effect.sync(() => void snapshots.set(networkAccountId, snapshot)),
    adStoriesAs: (networkAccountId, given) =>
      Effect.sync(() => void stories.set(networkAccountId, given)),
    listsAs: (accounts) => Effect.sync(() => void (listing = accounts)),
    calls: Effect.sync(() => [...calls]),
    objects: Effect.sync(() => [...objects.values()]),
    tokens: Effect.sync(() => [...tokens]),
    adapter,
  });
});
