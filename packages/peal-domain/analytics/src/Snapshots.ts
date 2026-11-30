import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccountCounters, AccountDay, type AccountMetrics, Count, Given, PostMetrics } from "./Metrics.ts";
import { Platform } from "./Platform.ts";
import { UntrackReason } from "./Post/UntrackPost.command.ts";
import { inRange, type Range } from "./Range.ts";

/** A tracked post as the store keeps it: ids, where it lives, and its latest metrics. */
export const PostRow = Schema.Struct({
  targetId: PostTargetId,
  postId: PostId,
  workspaceId: WorkspaceId,
  accountId: ChannelId,
  platform: Platform,
  platformPostId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
  untracked: Schema.NullOr(UntrackReason),
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
  latest: Schema.NullOr(PostMetrics),
});
export type PostRow = typeof PostRow.Type;

/** A post's metrics at one turn. */
export const Snapshot = Schema.Struct({ at: Schema.DateTimeUtc, metrics: PostMetrics });
export type Snapshot = typeof Snapshot.Type;

/** A post's metrics over time: the post, then each snapshot, oldest first. */
export const PostHistory = Schema.Struct({ ...PostRow.fields, snapshots: Schema.Array(Snapshot) });
export type PostHistory = typeof PostHistory.Type;

/**
 * One UTC day of an account: the counters a refresh read that day (the
 * last one of the day), and the views and reach its platform counted for
 * it. Null where nothing told it.
 */
export const DayRow = Schema.Struct({ ...AccountCounters.fields, ...AccountDay.fields });
export type DayRow = typeof DayRow.Type;

/** A tracked account's metrics: its counters last read, and its days in the range asked, oldest first. */
export const AccountHistory = Schema.Struct({
  accountId: ChannelId,
  workspaceId: WorkspaceId,
  platform: Platform,
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
  counters: Schema.NullOr(AccountCounters),
  days: Schema.Array(DayRow),
});
export type AccountHistory = typeof AccountHistory.Type;

/**
 * Totals of the posts published over a range: how many, and the sum of
 * their latest metrics. A sum no post gives is null, never zero.
 */
export const Totals = Schema.Struct({
  posts: Count,
  likes: Count,
  comments: Count,
  shares: Count,
  quotes: Given,
  impressions: Given,
  clicks: Given,
  reach: Given,
  saves: Given,
});
export type Totals = typeof Totals.Type;

/** One account's line of a workspace's summary. */
export const AccountLine = Schema.Struct({
  accountId: ChannelId,
  platform: Platform,
  followers: Given,
  totals: Totals,
});

/** A workspace's summary over a range: each account still in it, and the whole. */
export const WorkspaceSummary = Schema.Struct({ accounts: Schema.Array(AccountLine), totals: Totals });
export type WorkspaceSummary = typeof WorkspaceSummary.Type;

/**
 * Where analytics keeps what it read: the tracked posts and accounts
 * (written by the `Ledger` projection from the model's events), each
 * post's snapshots and each account's days (written by the refresh
 * policies, as facts, never events), read by the queries. Production backs
 * it with Postgres (on main: `analytics.tracked_posts`, `metric_snapshots`,
 * `tracked_channels`, `account_snapshots`); stories with memory.
 *
 * Its contract, which every implementation keeps:
 * - `savePost` updates the post's latest metrics and adds its snapshot in
 *   one statement, only where the post's row is there and not `removed`:
 *   a post erased or removed in the middle of a refresh keeps nothing.
 *   Saving the same turn again (`at`) writes the same snapshot.
 * - `saveAccount` is the same for an account still in its workspace: its
 *   counters, and one row per UTC day, a later refresh revising a day.
 * - After `eraseWorkspace`, nothing of that workspace is written again:
 *   the store keeps its id, so a row the projection writes late is dropped.
 * - Every write may run again with the same arguments and gives the same
 *   rows (policies and projections run at least once).
 * - Account days are kept as long as their platform allows
 *   (`retentionDaysOf`): the store purges older days itself, a sweep the
 *   server runs (see the report). Posts are removed by the model.
 * - The listings (`postsOf`, `postsIn`, `accountsIn`) read in pages of 500
 *   in production; an erasure or a return walks them whole.
 */
export class Snapshots extends Context.Service<
  Snapshots,
  {
    readonly putPost: (row: Omit<PostRow, "untracked" | "refreshedAt" | "latest">) => Effect.Effect<void>;
    readonly untrackPost: (targetId: PostTargetId, reason: UntrackReason) => Effect.Effect<void>;
    readonly movePost: (targetId: PostTargetId, accountId: ChannelId) => Effect.Effect<void>;
    readonly forgetPost: (targetId: PostTargetId) => Effect.Effect<void>;
    readonly savePost: (targetId: PostTargetId, at: DateTime.Utc, metrics: PostMetrics) => Effect.Effect<void>;
    readonly putAccount: (row: {
      readonly accountId: ChannelId;
      readonly workspaceId: WorkspaceId;
      readonly platform: Platform;
    }) => Effect.Effect<void>;
    /** The account left its workspace: no longer reported, and nothing saved for it. */
    readonly leaveAccount: (accountId: ChannelId) => Effect.Effect<void>;
    /** Its days, counters and posts become `to`'s; `from`'s row goes. */
    readonly moveAccount: (from: ChannelId, to: ChannelId) => Effect.Effect<void>;
    /** The account's row, its days, and its posts with their snapshots. */
    readonly forgetAccount: (accountId: ChannelId) => Effect.Effect<void>;
    readonly saveAccount: (accountId: ChannelId, at: DateTime.Utc, metrics: AccountMetrics) => Effect.Effect<void>;
    readonly eraseWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
    readonly postsOf: (accountId: ChannelId) => Effect.Effect<ReadonlyArray<PostTargetId>>;
    readonly postsIn: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<PostTargetId>>;
    readonly accountsIn: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<ChannelId>>;
    readonly post: (workspaceId: WorkspaceId, targetId: PostTargetId) => Effect.Effect<Option.Option<PostHistory>>;
    readonly account: (
      workspaceId: WorkspaceId,
      accountId: ChannelId,
      range: Range,
    ) => Effect.Effect<Option.Option<AccountHistory>>;
    readonly summary: (workspaceId: WorkspaceId, range: Range) => Effect.Effect<WorkspaceSummary>;
  }
>()("Analytics/Snapshots") {}

interface AccountEntry {
  readonly accountId: ChannelId;
  readonly workspaceId: WorkspaceId;
  readonly platform: Platform;
  readonly left: boolean;
  readonly refreshedAt: DateTime.Utc | null;
  readonly counters: AccountCounters | null;
  readonly days: Map<string, DayRow>;
}

const millis = DateTime.toEpochMillis;

const sumGiven = (values: ReadonlyArray<number | null>): number | null =>
  values.some((value) => value !== null) ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;

/** Totals of these metrics: a sum no post gives stays null. */
export const totalsOf = (all: ReadonlyArray<PostMetrics>): Totals => ({
  posts: all.length,
  likes: all.reduce((sum, m) => sum + m.likes, 0),
  comments: all.reduce((sum, m) => sum + m.comments, 0),
  shares: all.reduce((sum, m) => sum + m.shares, 0),
  quotes: sumGiven(all.map((m) => m.quotes)),
  impressions: sumGiven(all.map((m) => m.impressions)),
  clicks: sumGiven(all.map((m) => m.clicks)),
  reach: sumGiven(all.map((m) => m.reach)),
  saves: sumGiven(all.map((m) => m.saves)),
});

/** A store in memory, for stories and tests. */
export const memorySnapshots = () => {
  const posts = new Map<PostTargetId, PostRow>();
  const snapshots = new Map<PostTargetId, Map<number, Snapshot>>();
  const accounts = new Map<ChannelId, AccountEntry>();
  const erased = new Set<WorkspaceId>();

  const forgetPostNow = (targetId: PostTargetId) => {
    posts.delete(targetId);
    snapshots.delete(targetId);
  };
  const editPost = (targetId: PostTargetId, change: (row: PostRow) => PostRow) => {
    const row = posts.get(targetId);
    if (row !== undefined) posts.set(targetId, change(row));
  };

  return Layer.succeed(Snapshots, {
    putPost: (row) =>
      Effect.sync(() => {
        if (erased.has(row.workspaceId) || posts.has(row.targetId)) return;
        posts.set(row.targetId, { ...row, untracked: null, refreshedAt: null, latest: null });
      }),
    untrackPost: (targetId, reason) => Effect.sync(() => editPost(targetId, (row) => ({ ...row, untracked: reason }))),
    movePost: (targetId, accountId) => Effect.sync(() => editPost(targetId, (row) => ({ ...row, accountId }))),
    forgetPost: (targetId) => Effect.sync(() => forgetPostNow(targetId)),
    savePost: (targetId, at, metrics) =>
      Effect.sync(() => {
        const row = posts.get(targetId);
        if (row === undefined || row.untracked === "removed") return;
        const keep = row.refreshedAt === null || millis(at) >= millis(row.refreshedAt);
        if (keep) posts.set(targetId, { ...row, refreshedAt: at, latest: metrics });
        const series = snapshots.get(targetId) ?? new Map<number, Snapshot>();
        series.set(millis(at), { at, metrics });
        snapshots.set(targetId, series);
      }),
    putAccount: (row) =>
      Effect.sync(() => {
        if (erased.has(row.workspaceId) || accounts.has(row.accountId)) return;
        accounts.set(row.accountId, { ...row, left: false, refreshedAt: null, counters: null, days: new Map() });
      }),
    leaveAccount: (accountId) =>
      Effect.sync(() => {
        const entry = accounts.get(accountId);
        if (entry !== undefined) accounts.set(accountId, { ...entry, left: true });
      }),
    moveAccount: (from, to) =>
      Effect.sync(() => {
        const old = accounts.get(from);
        const next = accounts.get(to);
        if (old === undefined) return;
        if (next === undefined) {
          // The new account's row is not written yet: it starts from the old one's.
          accounts.set(to, { ...old, accountId: to, left: false });
        } else {
          for (const [day, kept] of old.days) if (!next.days.has(day)) next.days.set(day, kept);
          accounts.set(to, {
            ...next,
            counters: next.counters ?? old.counters,
            refreshedAt: next.refreshedAt ?? old.refreshedAt,
          });
        }
        accounts.delete(from);
        for (const [targetId, row] of posts) if (row.accountId === from) posts.set(targetId, { ...row, accountId: to });
      }),
    forgetAccount: (accountId) =>
      Effect.sync(() => {
        accounts.delete(accountId);
        for (const [targetId, row] of posts) if (row.accountId === accountId) forgetPostNow(targetId);
      }),
    saveAccount: (accountId, at, metrics) =>
      Effect.sync(() => {
        const entry = accounts.get(accountId);
        if (entry === undefined || entry.left) return;
        // The counters read on a turn are that UTC day's; a day the platform dates itself revises the stored one.
        const today = calendarDayOf(at);
        const blank = (day: DayRow["day"]): DayRow => ({ day, followers: null, following: null, posts: null, views: null, reach: null });
        entry.days.set(today, { ...(entry.days.get(today) ?? blank(today)), ...metrics.counters });
        for (const counted of metrics.days) {
          entry.days.set(counted.day, { ...(entry.days.get(counted.day) ?? blank(counted.day)), views: counted.views, reach: counted.reach });
        }
        accounts.set(accountId, { ...entry, refreshedAt: at, counters: metrics.counters });
      }),
    eraseWorkspace: (workspaceId) =>
      Effect.sync(() => {
        erased.add(workspaceId);
        for (const [targetId, row] of posts) if (row.workspaceId === workspaceId) forgetPostNow(targetId);
        for (const [accountId, entry] of accounts) if (entry.workspaceId === workspaceId) accounts.delete(accountId);
      }),
    postsOf: (accountId) =>
      Effect.sync(() => [...posts.values()].filter((row) => row.accountId === accountId).map((row) => row.targetId)),
    postsIn: (workspaceId) =>
      Effect.sync(() => [...posts.values()].filter((row) => row.workspaceId === workspaceId).map((row) => row.targetId)),
    accountsIn: (workspaceId) =>
      Effect.sync(() =>
        [...accounts.values()].filter((entry) => entry.workspaceId === workspaceId).map((entry) => entry.accountId),
      ),
    post: (workspaceId, targetId) =>
      Effect.sync(() => {
        const row = posts.get(targetId);
        if (row === undefined || row.workspaceId !== workspaceId) return Option.none();
        const series = [...(snapshots.get(targetId)?.values() ?? [])].sort((a, b) => millis(a.at) - millis(b.at));
        return Option.some({ ...row, snapshots: series });
      }),
    account: (workspaceId, accountId, range) =>
      Effect.sync(() => {
        const entry = accounts.get(accountId);
        if (entry === undefined || entry.workspaceId !== workspaceId || entry.left) return Option.none();
        const days = [...entry.days.values()].filter((day) => inRange(day.day, range)).sort((a, b) => (a.day < b.day ? -1 : 1));
        return Option.some({
          accountId,
          workspaceId,
          platform: entry.platform,
          refreshedAt: entry.refreshedAt,
          counters: entry.counters,
          days,
        });
      }),
    summary: (workspaceId, range) =>
      Effect.sync(() => {
        const present = [...accounts.values()].filter((entry) => entry.workspaceId === workspaceId && !entry.left);
        const published = (accountId: ChannelId) =>
          [...posts.values()].filter(
            (row) => row.accountId === accountId && inRange(calendarDayOf(row.publishedAt), range) && row.latest !== null,
          );
        const lines = present.map((entry) => ({
          accountId: entry.accountId,
          platform: entry.platform,
          followers: entry.counters?.followers ?? null,
          totals: totalsOf(published(entry.accountId).flatMap((row) => (row.latest === null ? [] : [row.latest]))),
        }));
        const all = present.flatMap((entry) =>
          published(entry.accountId).flatMap((row) => (row.latest === null ? [] : [row.latest])),
        );
        return { accounts: lines, totals: totalsOf(all) };
      }),
  });
};

/** A fresh store in memory each time it is built. */
export const MemorySnapshots = Layer.suspend(memorySnapshots);
