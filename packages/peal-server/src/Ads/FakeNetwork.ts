import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { AdInsightRow, AdPreview } from "peal-contract/AdsSchemasB2";
import type { AdTargetingOption } from "peal-contract/AdsSchemasC1";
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
import type { HashedAudienceUser, HashedConversionEvent } from "./AudienceHashing.ts";
import type {
  ManagedAd,
  ManagedAdReview,
  ManagedAdSet,
  ManagedAudience,
  ManagedCampaign,
  ManagedCreative,
  ManagedImage,
  ManagedLead,
  ManagedLeadForm,
  ManagedReport,
  ManagedSavedAudience,
  ManagedTrackingTag,
  ManagedTrackingTagDiagnostic,
  ManagedTrackingTagStat,
  ManagedVideo,
  NetworkManagementAdapter,
} from "./ManagementTypes.ts";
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
    readonly reviewAs: (adId: string, review: ManagedAdReview) => Effect.Effect<void>;
    readonly insightsAs: (
      networkAccountId: NetworkAccountId,
      rows: ReadonlyArray<AdInsightRow>,
    ) => Effect.Effect<void>;
    /** What a sign-in's token reaches from now on; by default one active account, `meta:2001` or `google:2001`. */
    readonly listsAs: (accounts: ReadonlyArray<ListedAccount>) => Effect.Effect<void>;
    readonly calls: Effect.Effect<ReadonlyArray<FakeCall>>;
    readonly objects: Effect.Effect<ReadonlyArray<FakeObject>>;
    /** The tokens calls carried, to prove each used its own workspace's connection. Only a test reads them. */
    readonly tokens: Effect.Effect<ReadonlyArray<string>>;
    /** The SHA-256 hashed user records received by the adapter for an audience (never raw PII). */
    readonly audienceUsers: (
      audienceId: string,
    ) => Effect.Effect<ReadonlyArray<HashedAudienceUser>>;
    /** The SHA-256 hashed conversion events received by the adapter for a tag (never raw PII). */
    readonly conversionEvents: (
      tagId: string,
    ) => Effect.Effect<ReadonlyArray<HashedConversionEvent>>;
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
  const managedCampaigns = new Map<string, ManagedCampaign & { readonly account: string }>();
  const managedAdSets = new Map<string, ManagedAdSet & { readonly account: string }>();
  const managedAds = new Map<string, ManagedAd & { readonly account: string }>();
  const managedReviews = new Map<string, ManagedAdReview>();
  const managedCreatives = new Map<string, ManagedCreative & { readonly account: string }>();
  const managedImages = new Map<string, ManagedImage & { readonly account: string }>();
  const managedVideos = new Map<string, ManagedVideo & { readonly account: string }>();
  const managedInsights = new Map<string, ReadonlyArray<AdInsightRow>>();
  const managedReports = new Map<string, ManagedReport & { readonly account: string }>();
  const managedAudiences = new Map<string, ManagedAudience & { readonly account: string }>();
  const managedAudienceUsers = new Map<string, Array<HashedAudienceUser>>();
  const managedSavedAudiences = new Map<
    string,
    ManagedSavedAudience & { readonly account: string }
  >();
  const managedLeadForms = new Map<string, ManagedLeadForm & { readonly account: string }>();
  const managedLeads = new Map<string, ManagedLead & { readonly account: string }>();
  const managedTrackingTags = new Map<string, ManagedTrackingTag & { readonly account: string }>();
  const managedConversionEvents = new Map<string, Array<HashedConversionEvent>>();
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
  const refusal = (given: FakeAnswer): Effect.Effect<never, Reads> | undefined => {
    if (given._tag === "refuse") {
      return Effect.fail(
        NetworkRefused.make({ kind: given.kind, code: given.code ?? "synthetic" }),
      );
    }
    if (given._tag === "unavailable") {
      return Effect.fail(
        NetworkUnavailable.make({ code: "synthetic-unavailable", retryAfterMillis: null }),
      );
    }
    if (given._tag === "tokenRejected") return Effect.fail(TokenRejected.make());
    return undefined;
  };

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
        const managedCampaign = managedCampaigns.get(reach.objectId);
        const managedAdSet = managedAdSets.get(reach.objectId);
        const managedAd = managedAds.get(reach.objectId);
        let object: ObjectKind | null = target?.object ?? null;
        if (object === null) {
          if (managedCampaign !== undefined) object = "campaign";
          else if (managedAdSet !== undefined) object = "adSet";
          else if (managedAd !== undefined) object = "ad";
        }
        const given = take(
          {
            op: "isRunning",
            networkAccountId: reach.networkAccountId,
            object,
            running: null,
          },
          reach.token,
        );
        if (given._tag === "lose") return lostRead;
        if (given._tag === "unknown") return Effect.succeed({ _tag: "Unknown" as const });
        const refused = refusal(given);
        if (refused !== undefined) return refused;
        if (target !== undefined)
          return Effect.succeed({ _tag: "Found" as const, running: target.running });
        if (managedCampaign !== undefined) {
          return Effect.succeed({
            _tag: "Found" as const,
            running: managedCampaign.status === "active",
          });
        }
        if (managedAdSet !== undefined) {
          return Effect.succeed({
            _tag: "Found" as const,
            running: managedAdSet.status === "active",
          });
        }
        if (managedAd !== undefined) {
          return Effect.succeed({
            _tag: "Found" as const,
            running: managedAd.status === "active",
          });
        }
        return Effect.succeed({ _tag: "Unknown" as const });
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
    management: ((): NetworkManagementAdapter => {
      const stripAccount = <T extends { readonly account: string }>(row: T): Omit<T, "account"> => {
        const { account: _a, ...rest } = row;
        return rest;
      };
      const paginate = <T extends { readonly id: string }>(
        rows: ReadonlyArray<T>,
        limit = 50,
        cursor?: string,
      ) => {
        const start =
          cursor === undefined ? 0 : Math.max(0, rows.findIndex((r) => r.id === cursor) + 1);
        const slice = rows.slice(start, start + limit);
        const next = start + limit < rows.length ? (slice[slice.length - 1]?.id ?? null) : null;
        return { items: slice, nextCursor: next };
      };
      const checkRead = (reach: {
        readonly networkAccountId: NetworkAccountId;
        readonly token: Redacted.Redacted<string>;
      }) => {
        const given = take(
          { op: "read", networkAccountId: reach.networkAccountId, object: null, running: null },
          reach.token,
        );
        if (given._tag === "lose") return lostRead;
        return refusal(given);
      };
      const checkWrite = (
        reach: {
          readonly networkAccountId: NetworkAccountId;
          readonly token: Redacted.Redacted<string>;
        },
        op: FakeOp,
        object: ObjectKind | null,
        running: boolean | null,
      ) => {
        const given = take(
          { op, networkAccountId: reach.networkAccountId, object, running },
          reach.token,
        );
        return { given, refused: refusal(given) };
      };
      return {
        listCampaigns: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly items: ReadonlyArray<ManagedCampaign>;
                readonly nextCursor: string | null;
              },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedCampaigns
                .values()
                .filter((r) => r.account === reach.networkAccountId)
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        getCampaign: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedCampaign | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const found = managedCampaigns.get(reach.campaignId);
            return Effect.succeed(
              found !== undefined && found.account === reach.networkAccountId
                ? stripAccount(found)
                : null,
            );
          }),
        createCampaign: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedCampaign, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "campaign", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const now = DateTime.nowUnsafe();
            const row = {
              account: reach.networkAccountId,
              id: `fake-campaign-${made}`,
              name: reach.name,
              status: "paused" as const,
              objective: reach.objective,
              buyingType: "AUCTION",
              dailyBudget: reach.budget?.type === "daily" ? reach.budget.amount : null,
              lifetimeBudget: reach.budget?.type === "lifetime" ? reach.budget.amount : null,
              spendCap: reach.spendCap ?? null,
              createdAt: now,
              updatedAt: now,
            };
            managedCampaigns.set(row.id, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        updateCampaign: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedCampaign, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "campaign", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedCampaigns.get(reach.campaignId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = {
              ...existing,
              ...(reach.name === undefined ? {} : { name: reach.name }),
              ...(reach.budget === undefined
                ? {}
                : {
                    dailyBudget: reach.budget.type === "daily" ? reach.budget.amount : null,
                    lifetimeBudget: reach.budget.type === "lifetime" ? reach.budget.amount : null,
                  }),
              ...(reach.spendCap === undefined ? {} : { spendCap: reach.spendCap }),
              updatedAt: DateTime.nowUnsafe(),
            };
            managedCampaigns.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        deleteCampaign: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", "campaign", false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedCampaigns.get(reach.campaignId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedCampaigns.delete(reach.campaignId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        setCampaignStatus: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedCampaign, Writes> => {
            const { given, refused } = checkWrite(
              reach,
              "setRunning",
              "campaign",
              reach.status === "active",
            );
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedCampaigns.get(reach.campaignId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = { ...existing, status: reach.status, updatedAt: DateTime.nowUnsafe() };
            managedCampaigns.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        duplicateCampaign: (reach) =>
          Effect.suspend(
            (): Effect.Effect<{ readonly copiedId: string; readonly status: "paused" }, Writes> => {
              const { given, refused } = checkWrite(reach, "create", "campaign", null);
              if (refused !== undefined) return refused;
              if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
              const existing = managedCampaigns.get(reach.objectId);
              if (existing === undefined || existing.account !== reach.networkAccountId) {
                return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
              }
              made += 1;
              const copiedId = `fake-campaign-${made}`;
              const now = DateTime.nowUnsafe();
              managedCampaigns.set(copiedId, {
                ...existing,
                id: copiedId,
                name: reach.name ?? `${existing.name} (Copy)`,
                status: "paused",
                createdAt: now,
                updatedAt: now,
              });
              return given._tag === "lose"
                ? Effect.fail(OutcomeUnknown.make())
                : Effect.succeed({ copiedId, status: "paused" as const });
            },
          ),
        listAdSets: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              { readonly items: ReadonlyArray<ManagedAdSet>; readonly nextCursor: string | null },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedAdSets
                .values()
                .filter(
                  (r) =>
                    r.account === reach.networkAccountId &&
                    (reach.campaignId === undefined || r.campaignId === reach.campaignId),
                )
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        getAdSet: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAdSet | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const found = managedAdSets.get(reach.adSetId);
            return Effect.succeed(
              found !== undefined && found.account === reach.networkAccountId
                ? stripAccount(found)
                : null,
            );
          }),
        createAdSet: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAdSet, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "adSet", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const row = {
              account: reach.networkAccountId,
              id: `fake-adset-${made}`,
              campaignId: reach.campaignId,
              name: reach.name,
              status: "paused" as const,
              optimizationGoal: reach.optimizationGoal ?? "linkClicks",
              billingEvent: "IMPRESSIONS",
              bidStrategy: reach.bidStrategy ?? "lowestCost",
              bidAmount: reach.bidAmount ?? null,
              dailyBudget: reach.budget.type === "daily" ? reach.budget.amount : null,
              lifetimeBudget: reach.budget.type === "lifetime" ? reach.budget.amount : null,
              startsAt: reach.startsAt,
              endsAt: reach.endsAt,
              targeting: reach.targeting,
            };
            managedAdSets.set(row.id, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        updateAdSet: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAdSet, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "adSet", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAdSets.get(reach.adSetId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = {
              ...existing,
              ...(reach.name === undefined ? {} : { name: reach.name }),
              ...(reach.budget === undefined
                ? {}
                : {
                    dailyBudget: reach.budget.type === "daily" ? reach.budget.amount : null,
                    lifetimeBudget: reach.budget.type === "lifetime" ? reach.budget.amount : null,
                  }),
              ...(reach.bidAmount === undefined ? {} : { bidAmount: reach.bidAmount }),
              ...(reach.endsAt === undefined ? {} : { endsAt: reach.endsAt }),
              ...(reach.targeting === undefined ? {} : { targeting: reach.targeting }),
            };
            managedAdSets.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        deleteAdSet: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", "adSet", false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAdSets.get(reach.adSetId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedAdSets.delete(reach.adSetId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        setAdSetStatus: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAdSet, Writes> => {
            const { given, refused } = checkWrite(
              reach,
              "setRunning",
              "adSet",
              reach.status === "active",
            );
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAdSets.get(reach.adSetId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = { ...existing, status: reach.status };
            managedAdSets.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        duplicateAdSet: (reach) =>
          Effect.suspend(
            (): Effect.Effect<{ readonly copiedId: string; readonly status: "paused" }, Writes> => {
              const { given, refused } = checkWrite(reach, "create", "adSet", null);
              if (refused !== undefined) return refused;
              if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
              const existing = managedAdSets.get(reach.objectId);
              if (existing === undefined || existing.account !== reach.networkAccountId) {
                return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
              }
              made += 1;
              const copiedId = `fake-adset-${made}`;
              managedAdSets.set(copiedId, {
                ...existing,
                id: copiedId,
                campaignId: reach.parentId ?? existing.campaignId,
                name: reach.name ?? `${existing.name} (Copy)`,
                status: "paused",
              });
              return given._tag === "lose"
                ? Effect.fail(OutcomeUnknown.make())
                : Effect.succeed({ copiedId, status: "paused" as const });
            },
          ),
        listAds: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              { readonly items: ReadonlyArray<ManagedAd>; readonly nextCursor: string | null },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedAds
                .values()
                .filter(
                  (r) =>
                    r.account === reach.networkAccountId &&
                    (reach.campaignId === undefined || r.campaignId === reach.campaignId) &&
                    (reach.adSetId === undefined || r.adSetId === reach.adSetId),
                )
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        getAd: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAd | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const found = managedAds.get(reach.adId);
            return Effect.succeed(
              found !== undefined && found.account === reach.networkAccountId
                ? stripAccount(found)
                : null,
            );
          }),
        createAd: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAd, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "ad", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const adSet = managedAdSets.get(reach.adSetId);
            const row = {
              account: reach.networkAccountId,
              id: `fake-ad-${made}`,
              campaignId: adSet?.campaignId ?? null,
              adSetId: reach.adSetId,
              creativeId: reach.creative.creativeId ?? `fake-creative-${made}`,
              name: reach.name,
              status: "paused" as const,
              effectiveStatus: "PAUSED",
              createdAt: DateTime.nowUnsafe(),
            };
            managedAds.set(row.id, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        updateAd: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAd, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "ad", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAds.get(reach.adId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = {
              ...existing,
              ...(reach.name === undefined ? {} : { name: reach.name }),
              ...(reach.creative?.creativeId === undefined
                ? {}
                : { creativeId: reach.creative.creativeId }),
            };
            managedAds.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        deleteAd: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", "ad", false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAds.get(reach.adId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedAds.delete(reach.adId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        setAdStatus: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAd, Writes> => {
            const { given, refused } = checkWrite(
              reach,
              "setRunning",
              "ad",
              reach.status === "active",
            );
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAds.get(reach.adId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = {
              ...existing,
              status: reach.status,
              effectiveStatus: reach.status.toUpperCase(),
            };
            managedAds.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        duplicateAd: (reach) =>
          Effect.suspend(
            (): Effect.Effect<{ readonly copiedId: string; readonly status: "paused" }, Writes> => {
              const { given, refused } = checkWrite(reach, "create", "ad", null);
              if (refused !== undefined) return refused;
              if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
              const existing = managedAds.get(reach.objectId);
              if (existing === undefined || existing.account !== reach.networkAccountId) {
                return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
              }
              made += 1;
              const copiedId = `fake-ad-${made}`;
              managedAds.set(copiedId, {
                ...existing,
                id: copiedId,
                adSetId: reach.parentId ?? existing.adSetId,
                name: reach.name ?? `${existing.name} (Copy)`,
                status: "paused",
                effectiveStatus: "PAUSED",
                createdAt: DateTime.nowUnsafe(),
              });
              return given._tag === "lose"
                ? Effect.fail(OutcomeUnknown.make())
                : Effect.succeed({ copiedId, status: "paused" as const });
            },
          ),
        getAdReview: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAdReview | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const custom = managedReviews.get(reach.adId);
            if (custom !== undefined) return Effect.succeed(custom);
            const found = managedAds.get(reach.adId);
            if (found === undefined || found.account !== reach.networkAccountId) {
              return Effect.succeed(null);
            }
            let reviewStatus: "approved" | "rejected" | "inReview" | "paused" = "approved";
            if (found.status === "rejected") reviewStatus = "rejected";
            else if (found.status === "inReview") reviewStatus = "inReview";
            else if (found.status === "paused") reviewStatus = "paused";
            return Effect.succeed({
              adId: found.id,
              reviewStatus,
              effectiveStatus: found.effectiveStatus,
              issues: [],
            });
          }),
        listCreatives: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly items: ReadonlyArray<ManagedCreative>;
                readonly nextCursor: string | null;
              },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedCreatives
                .values()
                .filter((r) => r.account === reach.networkAccountId)
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        getCreative: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedCreative | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const found = managedCreatives.get(reach.creativeId);
            return Effect.succeed(
              found !== undefined && found.account === reach.networkAccountId
                ? stripAccount(found)
                : null,
            );
          }),
        createCreative: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedCreative, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "ad", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const row = {
              account: reach.networkAccountId,
              id: `fake-creative-${made}`,
              name: reach.name,
              title: reach.creative.headline ?? null,
              body: reach.creative.primaryText ?? null,
              callToAction: reach.creative.callToAction ?? null,
              destinationUrl: reach.creative.destinationUrl ?? null,
              imageHash: reach.creative.imageHash ?? null,
              imageUrl: reach.creative.imageUrl ?? null,
              videoId: reach.creative.videoId ?? null,
              thumbnailUrl: reach.creative.imageUrl ?? null,
              status: "ACTIVE",
            };
            managedCreatives.set(row.id, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        updateCreative: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedCreative, Writes> => {
            const { given, refused } = checkWrite(reach, "create", "ad", null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedCreatives.get(reach.creativeId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = {
              ...existing,
              ...(reach.name === undefined ? {} : { name: reach.name }),
              ...(reach.status === undefined ? {} : { status: reach.status.toUpperCase() }),
            };
            managedCreatives.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        deleteCreative: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", "ad", false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedCreatives.get(reach.creativeId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedCreatives.delete(reach.creativeId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        listImages: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              { readonly items: ReadonlyArray<ManagedImage>; readonly nextCursor: string | null },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedImages
                .values()
                .filter((r) => r.account === reach.networkAccountId)
                .map(stripAccount)
                .toArray();
              const start =
                reach.cursor === undefined
                  ? 0
                  : Math.max(0, rows.findIndex((r) => r.hash === reach.cursor) + 1);
              const limit = reach.limit ?? 50;
              const slice = rows.slice(start, start + limit);
              const nextCursor =
                start + limit < rows.length ? (slice[slice.length - 1]?.hash ?? null) : null;
              return Effect.succeed({ items: slice, nextCursor });
            },
          ),
        uploadImage: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedImage, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const row = {
              account: reach.networkAccountId,
              hash: `fake-imghash-${made}`,
              name: reach.name ?? `image-${made}.png`,
              url: reach.sourceUrl ?? `https://cdn.fake.invalid/images/${made}.png`,
              width: 1200,
              height: 628,
              createdAt: DateTime.nowUnsafe(),
            };
            managedImages.set(row.hash, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        listVideos: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              { readonly items: ReadonlyArray<ManagedVideo>; readonly nextCursor: string | null },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedVideos
                .values()
                .filter((r) => r.account === reach.networkAccountId)
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        uploadVideo: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedVideo, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const row = {
              account: reach.networkAccountId,
              id: `fake-video-${made}`,
              title: reach.title ?? `Video ${made}`,
              description: reach.description ?? null,
              lengthSeconds: 15,
              thumbnailUrl: `https://cdn.fake.invalid/videos/${made}.jpg`,
              status: "ready",
              createdAt: DateTime.nowUnsafe(),
            };
            managedVideos.set(row.id, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        deleteVideo: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", null, false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedVideos.get(reach.videoId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedVideos.delete(reach.videoId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        generatePreview: (reach) =>
          Effect.suspend((): Effect.Effect<AdPreview, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            return Effect.succeed({
              format: reach.format,
              iframeHtml: `<iframe src="https://preview.fake.invalid/${reach.format}" width="500" height="400"></iframe>`,
              previewUrl: `https://preview.fake.invalid/${reach.format}`,
            });
          }),
        getAdPreview: (reach) =>
          Effect.suspend((): Effect.Effect<AdPreview, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const existing = managedAds.get(reach.adId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            return Effect.succeed({
              format: reach.format,
              iframeHtml: `<iframe src="https://preview.fake.invalid/ad/${reach.adId}/${reach.format}"></iframe>`,
              previewUrl: `https://preview.fake.invalid/ad/${reach.adId}/${reach.format}`,
            });
          }),
        queryInsights: (reach) =>
          Effect.suspend((): Effect.Effect<ReadonlyArray<AdInsightRow>, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const seeded = managedInsights.get(reach.networkAccountId) ?? [];
            const filtered = seeded.filter((row) => {
              if (reach.objectId !== undefined && row.objectId !== reach.objectId) return false;
              if (row.day !== null && (row.day < reach.since || row.day > reach.until))
                return false;
              return true;
            });
            return Effect.succeed(
              reach.limit === undefined ? filtered : filtered.slice(0, reach.limit),
            );
          }),
        createReport: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedReport, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const seeded = managedInsights.get(reach.networkAccountId) ?? [];
            const row = {
              account: reach.networkAccountId,
              reportId: `fake-report-${made}`,
              status: "completed" as const,
              percentComplete: 100,
              rows: seeded.filter(
                (r) => r.day === null || (r.day >= reach.since && r.day <= reach.until),
              ),
            };
            managedReports.set(row.reportId, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        getReport: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedReport | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const found = managedReports.get(reach.reportId);
            return Effect.succeed(
              found !== undefined && found.account === reach.networkAccountId
                ? stripAccount(found)
                : null,
            );
          }),
        searchTargeting: (reach) =>
          Effect.suspend((): Effect.Effect<ReadonlyArray<AdTargetingOption>, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const catalog: ReadonlyArray<AdTargetingOption> = [
              {
                id: "int-saas-1",
                name: "Software as a Service",
                type: "interest",
                path: ["Interests", "Business and industry", "Software as a Service"],
                description: "Synthetic B2B software interest",
                audienceSizeLowerBound: 1_200_000,
                audienceSizeUpperBound: 1_600_000,
              },
              {
                id: "int-marketing-2",
                name: "Digital marketing",
                type: "interest",
                path: ["Interests", "Business and industry", "Digital marketing"],
                description: "Synthetic marketing interest",
                audienceSizeLowerBound: 4_500_000,
                audienceSizeUpperBound: 5_200_000,
              },
              {
                id: "beh-owners-3",
                name: "Small business owners",
                type: "behavior",
                path: ["Behaviors", "Business", "Small business owners"],
                description: "Synthetic behavior option",
                audienceSizeLowerBound: 800_000,
                audienceSizeUpperBound: 1_100_000,
              },
              {
                id: "job-cto-4",
                name: "Chief Technology Officer",
                type: "jobTitle",
                path: ["Demographics", "Work", "Job Titles"],
                description: "Synthetic job title option",
                audienceSizeLowerBound: 150_000,
                audienceSizeUpperBound: 220_000,
              },
            ];
            const needle = reach.q.toLowerCase();
            const matches = catalog.filter(
              (item) =>
                (reach.type === undefined || item.type === reach.type) &&
                (item.name.toLowerCase().includes(needle) ||
                  (item.description ?? "").toLowerCase().includes(needle)),
            );
            return Effect.succeed(
              reach.limit === undefined ? matches : matches.slice(0, reach.limit),
            );
          }),
        browseTargeting: (reach) =>
          Effect.suspend((): Effect.Effect<ReadonlyArray<AdTargetingOption>, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const catalog: ReadonlyArray<AdTargetingOption> = [
              {
                id: "cat-business",
                name: "Business and industry",
                type: "interest",
                path: ["Interests", "Business and industry"],
                description: null,
                audienceSizeLowerBound: 20_000_000,
                audienceSizeUpperBound: 25_000_000,
              },
              {
                id: "cat-work",
                name: "Work and employers",
                type: "demographic",
                path: ["Demographics", "Work"],
                description: null,
                audienceSizeLowerBound: 10_000_000,
                audienceSizeUpperBound: 14_000_000,
              },
            ];
            const matches = catalog.filter(
              (item) => reach.type === undefined || item.type === reach.type,
            );
            return Effect.succeed(
              reach.limit === undefined ? matches : matches.slice(0, reach.limit),
            );
          }),
        estimateReach: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly estimateReady: boolean;
                readonly usersLowerBound: number | null;
                readonly usersUpperBound: number | null;
              },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const countries = Math.max(1, reach.targeting.countries.length);
              return Effect.succeed({
                estimateReady: true,
                usersLowerBound: countries * 250_000,
                usersUpperBound: countries * 400_000,
              });
            },
          ),
        estimateBidPricing: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly estimateReady: boolean;
                readonly suggestedBidMin: number | null;
                readonly suggestedBidMedian: number | null;
                readonly suggestedBidMax: number | null;
                readonly estimatedDailyReachLowerBound: number | null;
                readonly estimatedDailyReachUpperBound: number | null;
              },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              return Effect.succeed({
                estimateReady: true,
                suggestedBidMin: 45,
                suggestedBidMedian: 90,
                suggestedBidMax: 165,
                estimatedDailyReachLowerBound: 2_500,
                estimatedDailyReachUpperBound: 6_000,
              });
            },
          ),
        listAudiences: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly items: ReadonlyArray<ManagedAudience>;
                readonly nextCursor: string | null;
              },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedAudiences
                .values()
                .filter((r) => r.account === reach.networkAccountId)
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        getAudience: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAudience | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const found = managedAudiences.get(reach.audienceId);
            return Effect.succeed(
              found !== undefined && found.account === reach.networkAccountId
                ? stripAccount(found)
                : null,
            );
          }),
        createAudience: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAudience, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const now = DateTime.nowUnsafe();
            const row = {
              account: reach.networkAccountId,
              id: `fake-audience-${made}`,
              name: reach.name,
              description: reach.description ?? null,
              subtype: reach.subtype,
              approximateCountLowerBound: 0,
              approximateCountUpperBound: 0,
              customerFileSource: reach.customerFileSource ?? null,
              status: "ready",
              createdAt: now,
              updatedAt: now,
            };
            managedAudiences.set(row.id, row);
            managedAudienceUsers.set(row.id, []);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        updateAudience: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedAudience, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAudiences.get(reach.audienceId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = {
              ...existing,
              ...(reach.name === undefined ? {} : { name: reach.name }),
              ...(reach.description === undefined ? {} : { description: reach.description }),
              updatedAt: DateTime.nowUnsafe(),
            };
            managedAudiences.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        deleteAudience: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", null, false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAudiences.get(reach.audienceId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedAudiences.delete(reach.audienceId);
            managedAudienceUsers.delete(reach.audienceId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        addAudienceUsers: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              { readonly receivedCount: number; readonly sessionId: string | null },
              Writes
            > => {
              const { given, refused } = checkWrite(reach, "create", null, null);
              if (refused !== undefined) return refused;
              if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
              const existing = managedAudiences.get(reach.audienceId);
              if (existing === undefined || existing.account !== reach.networkAccountId) {
                return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
              }
              const list = managedAudienceUsers.get(reach.audienceId) ?? [];
              list.push(...reach.users);
              managedAudienceUsers.set(reach.audienceId, list);
              managedAudiences.set(reach.audienceId, {
                ...existing,
                approximateCountLowerBound: list.length,
                approximateCountUpperBound: list.length,
                updatedAt: DateTime.nowUnsafe(),
              });
              return given._tag === "lose"
                ? Effect.fail(OutcomeUnknown.make())
                : Effect.succeed({
                    receivedCount: reach.users.length,
                    sessionId: `fake-session-${reach.audienceId}`,
                  });
            },
          ),
        removeAudienceUsers: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              { readonly receivedCount: number; readonly sessionId: string | null },
              Writes
            > => {
              const { given, refused } = checkWrite(reach, "setRunning", null, false);
              if (refused !== undefined) return refused;
              if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
              const existing = managedAudiences.get(reach.audienceId);
              if (existing === undefined || existing.account !== reach.networkAccountId) {
                return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
              }
              const toRemove = new Set(
                reach.users.flatMap((u) =>
                  [u.emailHash, u.phoneHash, u.externalIdHash].filter(Boolean),
                ),
              );
              const current = managedAudienceUsers.get(reach.audienceId) ?? [];
              const kept = current.filter(
                (u) =>
                  !(
                    (u.emailHash !== null && toRemove.has(u.emailHash)) ||
                    (u.phoneHash !== null && toRemove.has(u.phoneHash)) ||
                    (u.externalIdHash !== null && toRemove.has(u.externalIdHash))
                  ),
              );
              managedAudienceUsers.set(reach.audienceId, kept);
              managedAudiences.set(reach.audienceId, {
                ...existing,
                approximateCountLowerBound: kept.length,
                approximateCountUpperBound: kept.length,
                updatedAt: DateTime.nowUnsafe(),
              });
              return given._tag === "lose"
                ? Effect.fail(OutcomeUnknown.make())
                : Effect.succeed({
                    receivedCount: reach.users.length,
                    sessionId: `fake-session-rm-${reach.audienceId}`,
                  });
            },
          ),
        addAudienceCompanies: (reach) =>
          Effect.suspend((): Effect.Effect<{ readonly receivedCount: number }, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedAudiences.get(reach.audienceId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed({ receivedCount: reach.companies.length });
          }),
        listSavedAudiences: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly items: ReadonlyArray<ManagedSavedAudience>;
                readonly nextCursor: string | null;
              },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedSavedAudiences
                .values()
                .filter((r) => r.account === reach.networkAccountId)
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        listLeadForms: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly items: ReadonlyArray<ManagedLeadForm>;
                readonly nextCursor: string | null;
              },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedLeadForms
                .values()
                .filter(
                  (r) =>
                    r.account === reach.networkAccountId &&
                    (reach.pageId === undefined || r.pageId === reach.pageId),
                )
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        getLeadForm: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedLeadForm | null, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const found = managedLeadForms.get(reach.formId);
            return Effect.succeed(
              found !== undefined && found.account === reach.networkAccountId
                ? stripAccount(found)
                : null,
            );
          }),
        createLeadForm: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedLeadForm, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const row = {
              account: reach.networkAccountId,
              id: `fake-form-${made}`,
              pageId: reach.pageId,
              name: reach.name,
              status: "ACTIVE",
              locale: reach.locale ?? "en_US",
              privacyPolicyUrl: reach.privacyPolicyUrl,
              leadsCount: 0,
              questions: [...reach.questions],
              createdAt: DateTime.nowUnsafe(),
            };
            managedLeadForms.set(row.id, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        deleteLeadForm: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", null, false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedLeadForms.get(reach.formId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedLeadForms.delete(reach.formId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        listLeads: (reach) =>
          Effect.suspend(
            (): Effect.Effect<
              { readonly items: ReadonlyArray<ManagedLead>; readonly nextCursor: string | null },
              Reads
            > => {
              const err = checkRead(reach);
              if (err !== undefined) return err;
              const rows = managedLeads
                .values()
                .filter(
                  (r) =>
                    r.account === reach.networkAccountId &&
                    (reach.formId === undefined || r.formId === reach.formId) &&
                    (reach.adId === undefined || r.adId === reach.adId),
                )
                .map(stripAccount)
                .toArray();
              return Effect.succeed(paginate(rows, reach.limit, reach.cursor));
            },
          ),
        createTestLead: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedLead, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const form = managedLeadForms.get(reach.formId);
            if (form === undefined || form.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            made += 1;
            const lead = {
              account: reach.networkAccountId,
              id: `fake-lead-${made}`,
              formId: reach.formId,
              adId: null,
              campaignId: null,
              isTest: true,
              fields: reach.fields ?? [
                { name: "email", values: ["synthetic-test@example.invalid"] },
              ],
              createdAt: DateTime.nowUnsafe(),
            };
            managedLeads.set(lead.id, lead);
            managedLeadForms.set(form.id, { ...form, leadsCount: (form.leadsCount ?? 0) + 1 });
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(lead));
          }),
        deleteLead: (reach) =>
          Effect.suspend((): Effect.Effect<void, Writes> => {
            const { given, refused } = checkWrite(reach, "setRunning", null, false);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedLeads.get(reach.leadId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            managedLeads.delete(reach.leadId);
            return given._tag === "lose" ? Effect.fail(OutcomeUnknown.make()) : Effect.void;
          }),
        listTrackingTags: (reach) =>
          Effect.suspend((): Effect.Effect<ReadonlyArray<ManagedTrackingTag>, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            return Effect.succeed(
              managedTrackingTags
                .values()
                .filter((r) => r.account === reach.networkAccountId)
                .map(stripAccount)
                .toArray(),
            );
          }),
        createTrackingTag: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedTrackingTag, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            made += 1;
            const row = {
              account: reach.networkAccountId,
              id: `fake-pixel-${made}`,
              name: reach.name,
              platform: reach.networkAccountId.split(":")[0] ?? "meta",
              status: "active",
              snippet: `<script>/* synthetic pixel ${made} */</script>`,
              automaticMatchingEnabled: true,
              lastFiredAt: null,
              createdAt: DateTime.nowUnsafe(),
            };
            managedTrackingTags.set(row.id, row);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(row));
          }),
        updateTrackingTag: (reach) =>
          Effect.suspend((): Effect.Effect<ManagedTrackingTag, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const existing = managedTrackingTags.get(reach.tagId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const updated = {
              ...existing,
              ...(reach.name === undefined ? {} : { name: reach.name }),
              ...(reach.automaticMatchingEnabled === undefined
                ? {}
                : { automaticMatchingEnabled: reach.automaticMatchingEnabled }),
            };
            managedTrackingTags.set(updated.id, updated);
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed(stripAccount(updated));
          }),
        getTrackingTagDiagnostics: (reach) =>
          Effect.suspend((): Effect.Effect<ReadonlyArray<ManagedTrackingTagDiagnostic>, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const existing = managedTrackingTags.get(reach.tagId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            return Effect.succeed([
              {
                key: "event_deduplication",
                title: "Event Deduplication",
                result: "passed",
                description: "Server-side event_id deduplication active.",
              },
            ]);
          }),
        getTrackingTagStats: (reach) =>
          Effect.suspend((): Effect.Effect<ReadonlyArray<ManagedTrackingTagStat>, Reads> => {
            const err = checkRead(reach);
            if (err !== undefined) return err;
            const existing = managedTrackingTags.get(reach.tagId);
            if (existing === undefined || existing.account !== reach.networkAccountId) {
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "objectNotFound" }));
            }
            const forwarded = managedConversionEvents.get(reach.tagId) ?? [];
            const counts = new Map<string, number>();
            for (const e of forwarded) counts.set(e.eventName, (counts.get(e.eventName) ?? 0) + 1);
            return Effect.succeed(
              [...counts.entries()].map(([event, count]) => ({ event, count, period: null })),
            );
          }),
        sendConversionEvents: (reach) =>
          Effect.suspend((): Effect.Effect<{ readonly receivedCount: number }, Writes> => {
            const { given, refused } = checkWrite(reach, "create", null, null);
            if (refused !== undefined) return refused;
            if (given._tag === "lose" && !given.acted) return Effect.fail(OutcomeUnknown.make());
            const list = managedConversionEvents.get(reach.tagId) ?? [];
            list.push(...reach.events);
            managedConversionEvents.set(reach.tagId, list);
            const tag = managedTrackingTags.get(reach.tagId);
            if (tag !== undefined) {
              managedTrackingTags.set(reach.tagId, { ...tag, lastFiredAt: DateTime.nowUnsafe() });
            }
            return given._tag === "lose"
              ? Effect.fail(OutcomeUnknown.make())
              : Effect.succeed({ receivedCount: reach.events.length });
          }),
      };
    })(),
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
    reviewAs: (adId, review) => Effect.sync(() => void managedReviews.set(adId, review)),
    insightsAs: (networkAccountId, rows) =>
      Effect.sync(() => void managedInsights.set(networkAccountId, rows)),
    listsAs: (accounts) => Effect.sync(() => void (listing = accounts)),
    calls: Effect.sync(() => [...calls]),
    objects: Effect.sync(() => [...objects.values()]),
    tokens: Effect.sync(() => [...tokens]),
    audienceUsers: (audienceId) =>
      Effect.sync(() => [...(managedAudienceUsers.get(audienceId) ?? [])]),
    conversionEvents: (tagId) => Effect.sync(() => [...(managedConversionEvents.get(tagId) ?? [])]),
    adapter,
  });
});
