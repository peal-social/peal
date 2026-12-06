import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { Amount } from "../Money.ts";

/**
 * Where a campaign, ad set or ad stands, as its network gives it.
 * `archived` is one a complete listing no longer names: kept, never deleted
 * on a listing cut short.
 */
export const ObjectStatus = Schema.Literals([
  "active",
  "paused",
  "inReview",
  "rejected",
  "completed",
  "archived",
  "other",
]);

/** A campaign as last read. */
export const Campaign = Schema.Struct({
  campaignId: Schema.String,
  name: Schema.String,
  status: ObjectStatus,
});
export type Campaign = typeof Campaign.Type;

/**
 * One day's numbers of one ad (Meta) or one campaign (both networks: an
 * adapter gives each campaign's own days under its id too) on one day of
 * the account's calendar: counts and money only, never who saw it.
 * `spend` in minor units, rounded up once where a network gives fractions.
 * "Insights", the word of the three APIs compared that read ads, and of
 * Meta's API.
 */
export const InsightDay = Schema.Struct({
  objectId: Schema.String,
  day: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  spend: Amount,
  impressions: Schema.Int,
  reach: Schema.NullOr(Schema.Int),
  clicks: Schema.Int,
  results: Schema.NullOr(Schema.Int),
});
export type InsightDay = typeof InsightDay.Type;

/**
 * What one read of an account gave: its campaigns and its days. `complete`
 * when every listing was read whole: only a complete read archives what it
 * no longer names.
 */
export const Snapshot = Schema.Struct({
  campaigns: Schema.Array(Campaign),
  days: Schema.Array(InsightDay),
  complete: Schema.Boolean,
});
export type Snapshot = typeof Snapshot.Type;

/**
 * What the network said of the account's own money when it was last read:
 * the spend cap its owner set there (null when none) and what it spent
 * against it (null when the network does not say), in minor units, with
 * when it was read.
 */
export const Described = Schema.Struct({
  spendCap: Schema.NullOr(Amount),
  amountSpent: Schema.NullOr(Amount),
  readAt: Schema.DateTimeUtc,
});
export type Described = typeof Described.Type;

/** How long a day's numbers are kept: thirteen months and a month, to compare a month with the same month a year before. */
export const retentionDays = 396;

/** The days a read covers, both included, as `YYYY-MM-DD` of the account's calendar. */
export interface DayRange {
  readonly since: string;
  readonly until: string;
}

/**
 * Which objects' days a read answers: the account's campaigns (each
 * campaign's own days, which a network's adapter gives under the
 * campaign's id beside its ads'), or the objects named.
 */
export type ObjectsRead =
  | { readonly _tag: "Campaigns" }
  | { readonly _tag: "Objects"; readonly objectIds: ReadonlyArray<string> };

/** A page of campaigns, by campaign id. */
export interface CampaignPage {
  readonly entries: ReadonlyArray<Campaign>;
  readonly cursor: string | null;
}

/**
 * What was read from the networks: facts, not decisions, so a plain store
 * the server writes, never events. The sync that fills it is the server's:
 * a sweep (`Cluster.Cron`) that takes the accounts due from `due`, reads
 * each through the account's `Gate`, and saves what it read with when the
 * account is next due, so where a sweep stopped is in this store, not in
 * one process's memory. An account joins the sweep when it is connected
 * (`Syncing`). The server keeps it on Postgres (one table per kind, days
 * kept {@link retentionDays} days), and the model reads it for its queries.
 */
export class Insights extends Context.Service<
  Insights,
  {
    /**
     * Save one read of a scheduled account, and when it is next due. A read not
     * `complete` archives nothing. Answers `false` without writing anything when
     * the account is no longer on the sweep (forgotten concurrently).
     */
    readonly save: (
      workspaceId: WorkspaceId,
      adAccountId: AdAccountId,
      snapshot: Snapshot,
      nextAt: Date,
    ) => Effect.Effect<boolean>;
    /**
     * Puts an account on the sweep, due at `at`, unless it is due sooner
     * already: a connection is read at once, and a second call moves
     * nothing later.
     */
    readonly schedule: (
      workspaceId: WorkspaceId,
      adAccountId: AdAccountId,
      at: Date,
    ) => Effect.Effect<void>;
    /** The accounts due at `now`, earliest first, at most `take`: the sweep's cursor. */
    readonly due: (now: Date, take: number) => Effect.Effect<ReadonlyArray<AdAccountId>>;
    /** Keeps what the network said of a scheduled account's own money on its last read; writes nothing once forgotten. */
    readonly describe: (adAccountId: AdAccountId, described: Described) => Effect.Effect<void>;
    /** What was last kept of each account's own money; an account never read is left out. */
    readonly described: (
      adAccountIds: ReadonlyArray<AdAccountId>,
    ) => Effect.Effect<ReadonlyMap<AdAccountId, Described>>;
    /** One account's campaigns, a page at a time. */
    readonly campaigns: (
      adAccountId: AdAccountId,
      page: { readonly after: string | null; readonly take: number },
    ) => Effect.Effect<CampaignPage>;
    /** The days kept of an account's objects in the range, by object then day. */
    readonly days: (
      adAccountId: AdAccountId,
      range: DayRange,
      objects: ObjectsRead,
    ) => Effect.Effect<ReadonlyArray<InsightDay>>;
    /** Forget everything read of an account, its money's facts too: it was disconnected, or its workspace erased. */
    readonly forget: (adAccountId: AdAccountId) => Effect.Effect<void>;
    /** Deletes the days before `day` (`YYYY-MM-DD`), of every account: the retention sweep. Answers how many went. */
    readonly purge: (day: string) => Effect.Effect<number>;
  }
>()("Peal/Ads/Insights") {}

/** The store in one process's memory: for stories and the local entry. */
export const MemoryInsights = Layer.sync(Insights, () => {
  const accounts = new Map<
    string,
    { campaigns: Map<string, Campaign>; days: Map<string, InsightDay>; nextAt: Date }
  >();
  const facts = new Map<AdAccountId, Described>();
  return Insights.of({
    describe: (adAccountId, described) =>
      Effect.sync(() => {
        if (!accounts.has(adAccountId)) return;
        facts.set(adAccountId, described);
      }),
    described: (adAccountIds) =>
      Effect.sync(
        () =>
          new Map(
            adAccountIds.flatMap((id) => {
              const kept = facts.get(id);
              return kept === undefined ? [] : [[id, kept] as const];
            }),
          ),
      ),
    save: (_, adAccountId, snapshot, nextAt) =>
      Effect.sync(() => {
        const kept = accounts.get(adAccountId);
        if (kept === undefined) return false;
        if (snapshot.complete) {
          for (const [id, campaign] of kept.campaigns) {
            if (!snapshot.campaigns.some((each) => each.campaignId === id)) {
              kept.campaigns.set(id, { ...campaign, status: "archived" });
            }
          }
        }
        for (const campaign of snapshot.campaigns)
          kept.campaigns.set(campaign.campaignId, campaign);
        for (const day of snapshot.days) kept.days.set(`${day.objectId}/${day.day}`, day);
        accounts.set(adAccountId, { ...kept, nextAt });
        return true;
      }),
    schedule: (_, adAccountId, at) =>
      Effect.sync(() => {
        const kept = accounts.get(adAccountId);
        if (kept === undefined)
          accounts.set(adAccountId, { campaigns: new Map(), days: new Map(), nextAt: at });
        else if (at.getTime() < kept.nextAt.getTime())
          accounts.set(adAccountId, { ...kept, nextAt: at });
      }),
    due: (now, take) =>
      Effect.sync(() =>
        [...accounts.entries()]
          .filter(([, kept]) => kept.nextAt.getTime() <= now.getTime())
          .sort(([, a], [, b]) => a.nextAt.getTime() - b.nextAt.getTime())
          .slice(0, take)
          .map(([id]) => id as AdAccountId),
      ),
    campaigns: (adAccountId, page) =>
      Effect.sync(() => {
        const all = [...(accounts.get(adAccountId)?.campaigns.values() ?? [])].sort((a, b) =>
          a.campaignId.localeCompare(b.campaignId),
        );
        const rest =
          page.after === null ? all : all.filter((each) => each.campaignId > (page.after ?? ""));
        const entries = rest.slice(0, page.take);
        return {
          entries,
          cursor: rest.length > page.take ? (entries.at(-1)?.campaignId ?? null) : null,
        };
      }),
    days: (adAccountId, range, objects) =>
      Effect.sync(() => {
        const kept = accounts.get(adAccountId);
        if (kept === undefined) return [];
        const wanted =
          objects._tag === "Campaigns"
            ? new Set(kept.campaigns.keys())
            : new Set(objects.objectIds);
        return [...kept.days.values()]
          .filter(
            (each) =>
              wanted.has(each.objectId) && each.day >= range.since && each.day <= range.until,
          )
          .sort((a, b) => a.objectId.localeCompare(b.objectId) || a.day.localeCompare(b.day));
      }),
    forget: (adAccountId) =>
      Effect.sync(() => {
        accounts.delete(adAccountId);
        facts.delete(adAccountId);
      }),
    purge: (day) =>
      Effect.sync(() => {
        let gone = 0;
        for (const kept of accounts.values()) {
          for (const [id, each] of kept.days) {
            if (each.day < day) {
              kept.days.delete(id);
              gone += 1;
            }
          }
        }
        return gone;
      }),
  });
});
