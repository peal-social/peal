import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SocialAccountCounters, SocialAccountDay, type SocialAccountMetrics, Count, Given, PostMetrics } from "./Metrics.ts";
import { Platform } from "./Platform.ts";
import { UntrackReason } from "./Post/UntrackPost.command.ts";
import { inRange, type Range } from "./Range.ts";

/** A tracked post as the store keeps it: ids, where it lives, and its latest metrics. */
export const PostRow = Schema.Struct({
  targetId: PostTargetId,
  postId: PostId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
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
 * One UTC day of a social account: the counters a refresh read that day (the
 * last one of the day), and the views and reach its platform counted for
 * it. Null where nothing told it.
 */
export const DayRow = Schema.Struct({ ...SocialAccountCounters.fields, ...SocialAccountDay.fields });
export type DayRow = typeof DayRow.Type;

/** A tracked social account's metrics: its counters last read, and its days in the range asked, oldest first. */
export const SocialAccountHistory = Schema.Struct({
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
  platform: Platform,
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
  counters: Schema.NullOr(SocialAccountCounters),
  days: Schema.Array(DayRow),
});
export type SocialAccountHistory = typeof SocialAccountHistory.Type;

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

/** One social account's line of a workspace's summary. */
export const SocialAccountLine = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Platform,
  followers: Given,
  totals: Totals,
});

/** A workspace's summary over a range: each social account still in it, and the whole. */
export const WorkspaceSummary = Schema.Struct({ socialAccounts: Schema.Array(SocialAccountLine), totals: Totals });
export type WorkspaceSummary = typeof WorkspaceSummary.Type;

/**
 * Where analytics keeps what it read: the tracked posts and social accounts
 * (written by the `Ledger` projection from the model's events), each
 * post's snapshots and each social account's days (written by the refresh
 * policies, as facts, never events), read by the queries. Production backs
 * it with Postgres (on main: `analytics.tracked_posts`, `metric_snapshots`,
 * `tracked_channels`, `account_snapshots`); stories with memory.
 *
 * Its contract, which every implementation keeps:
 * - `savePost` updates the post's latest metrics and adds its snapshot in
 *   one statement, only where the post's row is there and not `removed`:
 *   a post erased or removed in the middle of a refresh keeps nothing.
 *   Saving the same turn again (`at`) writes the same snapshot.
 * - `saveSocialAccount` is the same for a social account still in its workspace: its
 *   counters, and one row per UTC day, a later refresh revising a day.
 * - After `eraseWorkspace`, nothing of that workspace is written again:
 *   the store keeps its id, so a row the projection writes late is dropped.
 * - Every write may run again with the same arguments and gives the same
 *   rows (policies and projections run at least once).
 * - Social account days are kept as long as their platform allows
 *   (`retentionDaysOf`): the store purges older days itself, a sweep the
 *   server runs (see the report). Posts are removed by the model.
 * - The listings (`postsOf`, `postsIn`, `socialAccountsIn`) read in pages of 500
 *   in production; an erasure or a return walks them whole.
 */
export class Snapshots extends Context.Service<
  Snapshots,
  {
    readonly putPost: (row: Omit<PostRow, "untracked" | "refreshedAt" | "latest">) => Effect.Effect<void>;
    readonly untrackPost: (targetId: PostTargetId, reason: UntrackReason) => Effect.Effect<void>;
    readonly movePost: (targetId: PostTargetId, socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly forgetPost: (targetId: PostTargetId) => Effect.Effect<void>;
    readonly savePost: (targetId: PostTargetId, at: DateTime.Utc, metrics: PostMetrics) => Effect.Effect<void>;
    readonly putSocialAccount: (row: {
      readonly socialAccountId: SocialAccountId;
      readonly workspaceId: WorkspaceId;
      readonly platform: Platform;
    }) => Effect.Effect<void>;
    /** The social account left its workspace: no longer reported, and nothing saved for it. */
    readonly leaveSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    /** Its days, counters and posts become `to`'s; `from`'s row goes. */
    readonly moveSocialAccount: (from: SocialAccountId, to: SocialAccountId) => Effect.Effect<void>;
    /** The social account's row, its days, and its posts with their snapshots. */
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly saveSocialAccount: (socialAccountId: SocialAccountId, at: DateTime.Utc, metrics: SocialAccountMetrics) => Effect.Effect<void>;
    readonly eraseWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
    readonly postsOf: (socialAccountId: SocialAccountId) => Effect.Effect<ReadonlyArray<PostTargetId>>;
    readonly postsIn: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<PostTargetId>>;
    readonly socialAccountsIn: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<SocialAccountId>>;
    readonly post: (workspaceId: WorkspaceId, targetId: PostTargetId) => Effect.Effect<Option.Option<PostHistory>>;
    readonly socialAccount: (
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      range: Range,
    ) => Effect.Effect<Option.Option<SocialAccountHistory>>;
    readonly summary: (workspaceId: WorkspaceId, range: Range) => Effect.Effect<WorkspaceSummary>;
  }
>()("Analytics/Snapshots") {}

interface SocialAccountEntry {
  readonly socialAccountId: SocialAccountId;
  readonly workspaceId: WorkspaceId;
  readonly platform: Platform;
  readonly left: boolean;
  readonly refreshedAt: DateTime.Utc | null;
  readonly counters: SocialAccountCounters | null;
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
  const socialAccounts = new Map<SocialAccountId, SocialAccountEntry>();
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
    movePost: (targetId, socialAccountId) => Effect.sync(() => editPost(targetId, (row) => ({ ...row, socialAccountId }))),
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
    putSocialAccount: (row) =>
      Effect.sync(() => {
        if (erased.has(row.workspaceId) || socialAccounts.has(row.socialAccountId)) return;
        socialAccounts.set(row.socialAccountId, { ...row, left: false, refreshedAt: null, counters: null, days: new Map() });
      }),
    leaveSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        const entry = socialAccounts.get(socialAccountId);
        if (entry !== undefined) socialAccounts.set(socialAccountId, { ...entry, left: true });
      }),
    moveSocialAccount: (from, to) =>
      Effect.sync(() => {
        const old = socialAccounts.get(from);
        const next = socialAccounts.get(to);
        if (old === undefined) return;
        if (next === undefined) {
          // The new social account's row is not written yet: it starts from the old one's.
          socialAccounts.set(to, { ...old, socialAccountId: to, left: false });
        } else {
          for (const [day, kept] of old.days) if (!next.days.has(day)) next.days.set(day, kept);
          socialAccounts.set(to, {
            ...next,
            counters: next.counters ?? old.counters,
            refreshedAt: next.refreshedAt ?? old.refreshedAt,
          });
        }
        socialAccounts.delete(from);
        for (const [targetId, row] of posts) if (row.socialAccountId === from) posts.set(targetId, { ...row, socialAccountId: to });
      }),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        socialAccounts.delete(socialAccountId);
        for (const [targetId, row] of posts) if (row.socialAccountId === socialAccountId) forgetPostNow(targetId);
      }),
    saveSocialAccount: (socialAccountId, at, metrics) =>
      Effect.sync(() => {
        const entry = socialAccounts.get(socialAccountId);
        if (entry === undefined || entry.left) return;
        // The counters read on a turn are that UTC day's; a day the platform dates itself revises the stored one.
        const today = calendarDayOf(at);
        const blank = (day: DayRow["day"]): DayRow => ({ day, followers: null, following: null, posts: null, views: null, reach: null });
        entry.days.set(today, { ...(entry.days.get(today) ?? blank(today)), ...metrics.counters });
        for (const counted of metrics.days) {
          entry.days.set(counted.day, { ...(entry.days.get(counted.day) ?? blank(counted.day)), views: counted.views, reach: counted.reach });
        }
        socialAccounts.set(socialAccountId, { ...entry, refreshedAt: at, counters: metrics.counters });
      }),
    eraseWorkspace: (workspaceId) =>
      Effect.sync(() => {
        erased.add(workspaceId);
        for (const [targetId, row] of posts) if (row.workspaceId === workspaceId) forgetPostNow(targetId);
        for (const [socialAccountId, entry] of socialAccounts) if (entry.workspaceId === workspaceId) socialAccounts.delete(socialAccountId);
      }),
    postsOf: (socialAccountId) =>
      Effect.sync(() => [...posts.values()].filter((row) => row.socialAccountId === socialAccountId).map((row) => row.targetId)),
    postsIn: (workspaceId) =>
      Effect.sync(() => [...posts.values()].filter((row) => row.workspaceId === workspaceId).map((row) => row.targetId)),
    socialAccountsIn: (workspaceId) =>
      Effect.sync(() =>
        [...socialAccounts.values()].filter((entry) => entry.workspaceId === workspaceId).map((entry) => entry.socialAccountId),
      ),
    post: (workspaceId, targetId) =>
      Effect.sync(() => {
        const row = posts.get(targetId);
        if (row === undefined || row.workspaceId !== workspaceId) return Option.none();
        const series = [...(snapshots.get(targetId)?.values() ?? [])].sort((a, b) => millis(a.at) - millis(b.at));
        return Option.some({ ...row, snapshots: series });
      }),
    socialAccount: (workspaceId, socialAccountId, range) =>
      Effect.sync(() => {
        const entry = socialAccounts.get(socialAccountId);
        if (entry === undefined || entry.workspaceId !== workspaceId || entry.left) return Option.none();
        const days = [...entry.days.values()].filter((day) => inRange(day.day, range)).sort((a, b) => (a.day < b.day ? -1 : 1));
        return Option.some({
          socialAccountId,
          workspaceId,
          platform: entry.platform,
          refreshedAt: entry.refreshedAt,
          counters: entry.counters,
          days,
        });
      }),
    summary: (workspaceId, range) =>
      Effect.sync(() => {
        const present = [...socialAccounts.values()].filter((entry) => entry.workspaceId === workspaceId && !entry.left);
        const published = (socialAccountId: SocialAccountId) =>
          [...posts.values()].filter(
            (row) => row.socialAccountId === socialAccountId && inRange(calendarDayOf(row.publishedAt), range) && row.latest !== null,
          );
        const lines = present.map((entry) => ({
          socialAccountId: entry.socialAccountId,
          platform: entry.platform,
          followers: entry.counters?.followers ?? null,
          totals: totalsOf(published(entry.socialAccountId).flatMap((row) => (row.latest === null ? [] : [row.latest]))),
        }));
        const all = present.flatMap((entry) =>
          published(entry.socialAccountId).flatMap((row) => (row.latest === null ? [] : [row.latest])),
        );
        return { socialAccounts: lines, totals: totalsOf(all) };
      }),
  });
};

/** A fresh store in memory each time it is built. */
export const MemorySnapshots = Layer.suspend(memorySnapshots);
