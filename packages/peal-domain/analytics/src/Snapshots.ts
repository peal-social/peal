import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  SocialAccountCounters,
  SocialAccountDay,
  type SocialAccountMetrics,
  Count,
  Given,
  PostMetrics,
  type PostSource,
  PostSourceAddedLater,
} from "./Metrics.ts";
import { Platform } from "./Platform.ts";
import { UntrackReason } from "./Post/UntrackPost.command.ts";
import { inRange, type Range } from "./Range.ts";
import { retentionDaysOf } from "./Retention.ts";

/** A tracked post as the store keeps it: ids, where it lives, and its latest metrics. */
export const PostRow = Schema.Struct({
  targetId: PostTargetId,
  postId: Schema.NullOr(PostId),
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  platformPostId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
  source: PostSourceAddedLater,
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
export const DayRow = Schema.Struct({
  ...SocialAccountCounters.fields,
  ...SocialAccountDay.fields,
});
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
  views: Given.pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});
export type Totals = typeof Totals.Type;

/** One social account's line of a workspace's summary. */
export const SocialAccountLine = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Platform,
  followers: Given,
  totals: Totals,
});
export type SocialAccountLine = typeof SocialAccountLine.Type;

/** A workspace's summary over a range: each social account still in it, and the whole. */
export const WorkspaceSummary = Schema.Struct({
  socialAccounts: Schema.Array(SocialAccountLine),
  totals: Totals,
});
export type WorkspaceSummary = typeof WorkspaceSummary.Type;

/** Where a page of posts ended: opaque to callers, given back to read the next. */
export const Cursor = Schema.String.check(Schema.isMaxLength(200));
export type Cursor = typeof Cursor.Type;

/** A page of posts published over a range, oldest first, and where the next starts (null at the end). */
export const PostPage = Schema.Struct({
  posts: Schema.Array(PostRow),
  cursor: Schema.NullOr(Cursor),
});
export type PostPage = typeof PostPage.Type;

/** One UTC day of one social account of a workspace, for a report across them. */
export const SocialAccountDayRow = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Platform,
  ...DayRow.fields,
});
export type SocialAccountDayRow = typeof SocialAccountDayRow.Type;

/** What a purge removed: posts with their snapshots, and social account days. */
export interface Purged {
  readonly posts: number;
  readonly days: number;
}

/** The most posts a page holds. */
export const maxPage = 500;

/** Default and maximum items returned per entity type on a warehouse delta sync page. */
export const defaultDeltaPageSize = 100;
export const maxDeltaPageSize = 200;

/** One social account whose metrics were refreshed since a delta cursor. */
export const SocialAccountDeltaRow = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Platform,
  refreshedAt: Schema.DateTimeUtc,
  counters: SocialAccountCounters,
});
export type SocialAccountDeltaRow = typeof SocialAccountDeltaRow.Type;

/** High-water mark across posts and social accounts for incremental warehouse delta sync. */
export interface DeltaWatermark {
  readonly pAt: number;
  readonly pId: string;
  readonly aAt: number;
  readonly aId: string;
}

/** One page of incremental changes since a delta cursor. */
export const DeltaPage = Schema.Struct({
  posts: Schema.Array(PostRow),
  socialAccounts: Schema.Array(SocialAccountDeltaRow),
  cursor: Cursor,
  hasMore: Schema.Boolean,
});
export type DeltaPage = typeof DeltaPage.Type;

export const emptyDeltaWatermark: DeltaWatermark = { pAt: 0, pId: "", aAt: 0, aId: "" };

/** Encodes a delta watermark into an opaque cursor string. */
export const encodeDeltaCursor = (watermark: DeltaWatermark): Cursor =>
  `d1:${watermark.pAt}:${encodeURIComponent(watermark.pId)}|${watermark.aAt}:${encodeURIComponent(watermark.aId)}`;

/** Decodes a delta cursor string back into its watermark, or undefined if malformed. */
export const parseDeltaCursor = (cursor: Cursor): DeltaWatermark | undefined => {
  if (!cursor.startsWith("d1:")) return undefined;
  const body = cursor.slice(3);
  const split = body.indexOf("|");
  if (split < 1) return undefined;
  const postPart = body.slice(0, split);
  const accountPart = body.slice(split + 1);
  const pColon = postPart.indexOf(":");
  const aColon = accountPart.indexOf(":");
  if (pColon < 1 || aColon < 1) return undefined;
  const pAt = Number(postPart.slice(0, pColon));
  const aAt = Number(accountPart.slice(0, aColon));
  if (!Number.isSafeInteger(pAt) || pAt < 0 || !Number.isSafeInteger(aAt) || aAt < 0) {
    return undefined;
  }
  try {
    return {
      pAt,
      pId: decodeURIComponent(postPart.slice(pColon + 1)),
      aAt,
      aId: decodeURIComponent(accountPart.slice(aColon + 1)),
    };
  } catch {
    return undefined;
  }
};

/** A post's place in the order pages follow: when it went live, then its target. */
export const cursorOf = (row: Pick<PostRow, "publishedAt" | "targetId">): Cursor =>
  `${DateTime.toEpochMillis(row.publishedAt)}:${row.targetId}`;

/** A cursor read back, or undefined for one this store never gave. */
export const parseCursor = (
  cursor: Cursor,
): { readonly at: number; readonly targetId: string } | undefined => {
  const at = cursor.indexOf(":");
  const millis = Number(cursor.slice(0, at));
  return at < 1 || !Number.isSafeInteger(millis)
    ? undefined
    : { at: millis, targetId: cursor.slice(at + 1) };
};

const dayMillis = 24 * 60 * 60_000;

/** Whether a fact of `platform` dated `at` is past its retention at `now`. */
export const isExpired = (platform: Platform, at: DateTime.Utc, now: DateTime.Utc): boolean =>
  DateTime.toEpochMillis(at) + retentionDaysOf(platform) * dayMillis <= DateTime.toEpochMillis(now);

/**
 * Where analytics keeps what it read: the tracked posts and social accounts
 * (written by the `Ledger` projections from the model's events), each
 * post's snapshots and each social account's days (written by the refresh
 * policies, as facts, never events), read by the queries. Production backs
 * it with Postgres (the `analytics` schema); stories with memory.
 *
 * Its contract, which every implementation keeps:
 * - `savePost` updates the post's latest metrics and adds its snapshot in
 *   one statement, only where the post's row is there and not `removed`:
 *   a post erased or removed in the middle of a refresh keeps nothing.
 *   Saving the same turn again (`at`) writes the same snapshot.
 * - `saveSocialAccount` is the same for a social account still in its
 *   workspace: its counters, and one row per UTC day, a later refresh
 *   revising a day.
 * - After `eraseWorkspace`, nothing of that workspace is written again:
 *   the store keeps its id, so a row the projection writes late is dropped.
 * - Every write may run again with the same arguments and gives the same
 *   rows (policies and projections run at least once).
 * - A post's row is held while its post lives in the model, and released
 *   when the post is dropped (`releasePost`): its metrics stay, reported,
 *   until `purge`. `postsOf` and `postsIn` list only held posts: the ones a
 *   removal must also drop from the model.
 * - Retention is the store's own: `purge(now)` deletes every post whose
 *   platform's retention (`retentionDaysOf`) has passed since it went live,
 *   with its snapshots, and every social account day past it. The server
 *   runs it daily (a cluster cron); running it again deletes nothing more.
 * - `thinPost` keeps a post's last snapshot of each UTC day: once a post
 *   settles, its hourly turns are history and the day is the grain kept.
 * - Pages hold `maxPage` posts at most, oldest first by when they went
 *   live, then by target.
 */
export class Snapshots extends Context.Service<
  Snapshots,
  {
    readonly putPost: (
      row: Omit<PostRow, "untracked" | "refreshedAt" | "latest" | "source"> & {
        readonly source?: PostSource;
      },
    ) => Effect.Effect<void>;
    readonly untrackPost: (targetId: PostTargetId, reason: UntrackReason) => Effect.Effect<void>;
    readonly movePost: (
      targetId: PostTargetId,
      socialAccountId: SocialAccountId,
    ) => Effect.Effect<void>;
    /** The post was dropped from the model: its row and snapshots stay until their retention ends. */
    readonly releasePost: (targetId: PostTargetId) => Effect.Effect<void>;
    /** The post's row and its snapshots, now. */
    readonly forgetPost: (targetId: PostTargetId) => Effect.Effect<void>;
    readonly savePost: (
      targetId: PostTargetId,
      at: DateTime.Utc,
      metrics: PostMetrics,
    ) => Effect.Effect<void>;
    /** Keeps the post's last snapshot of each UTC day. */
    readonly thinPost: (targetId: PostTargetId) => Effect.Effect<void>;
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
    readonly saveSocialAccount: (
      socialAccountId: SocialAccountId,
      at: DateTime.Utc,
      metrics: SocialAccountMetrics,
    ) => Effect.Effect<void>;
    readonly eraseWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
    /** Deletes what passed its retention at `now`. */
    readonly purge: (now: DateTime.Utc) => Effect.Effect<Purged>;
    /** The held posts of a social account. */
    readonly postsOf: (
      socialAccountId: SocialAccountId,
    ) => Effect.Effect<ReadonlyArray<PostTargetId>>;
    /** The held posts of a workspace. */
    readonly postsIn: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<PostTargetId>>;
    readonly socialAccountsIn: (
      workspaceId: WorkspaceId,
    ) => Effect.Effect<ReadonlyArray<SocialAccountId>>;
    /** Active (non-left) social accounts tracked by analytics, for one workspace or across all workspaces. */
    readonly activeSocialAccounts: (workspaceId?: WorkspaceId) => Effect.Effect<
      ReadonlyArray<{
        readonly socialAccountId: SocialAccountId;
        readonly workspaceId: WorkspaceId;
        readonly platform: Platform;
      }>
    >;
    readonly post: (
      workspaceId: WorkspaceId,
      targetId: PostTargetId,
    ) => Effect.Effect<Option.Option<PostHistory>>;
    /** A post's metrics over time, looked up by its publishing `postId` (optionally narrowed to one social account). */
    readonly postByPostId: (
      workspaceId: WorkspaceId,
      postId: PostId,
      socialAccountId: SocialAccountId | null,
    ) => Effect.Effect<Option.Option<PostHistory>>;
    /** Finds an already-tracked post by its social account and native platform post id. */
    readonly findByPlatformPost: (
      socialAccountId: SocialAccountId,
      platformPostId: string,
    ) => Effect.Effect<
      Option.Option<{ readonly targetId: PostTargetId; readonly source: PostSource }>
    >;
    /** The likes last counted of a post, found by its social account and its id on the platform. */
    readonly likesOf: (
      socialAccountId: SocialAccountId,
      platformPostId: string,
    ) => Effect.Effect<Option.Option<number>>;
    /**
     * The posts a workspace published over a range (UTC days), on one
     * social account or all, a page at a time.
     */
    readonly published: (
      workspaceId: WorkspaceId,
      filter: { readonly socialAccountId: SocialAccountId | null; readonly range: Range },
      page: { readonly after: Cursor | null; readonly take: number },
    ) => Effect.Effect<PostPage>;
    /** Every day of the workspace's social accounts still in it, over a range, by account then day. */
    readonly days: (
      workspaceId: WorkspaceId,
      range: Range,
    ) => Effect.Effect<ReadonlyArray<SocialAccountDayRow>>;
    readonly socialAccount: (
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      range: Range,
    ) => Effect.Effect<Option.Option<SocialAccountHistory>>;
    readonly summary: (workspaceId: WorkspaceId, range: Range) => Effect.Effect<WorkspaceSummary>;
    /**
     * Incremental warehouse sync: posts and active social accounts whose
     * `refreshedAt` advanced strictly past `after`, ordered ascending by
     * `(refreshedAt, id)`.
     */
    readonly delta: (
      workspaceId: WorkspaceId,
      options: {
        readonly after: DeltaWatermark | null;
        readonly take: number;
        readonly platform: Platform | null;
        readonly socialAccountId: SocialAccountId | null;
      },
    ) => Effect.Effect<DeltaPage>;
    /**
     * All tracked posts in `range` matching the optional filters, together
     * with their chronological snapshot histories (oldest first), for derived
     * decay analysis.
     */
    readonly postTimelines: (
      workspaceId: WorkspaceId,
      filter: {
        readonly socialAccountId: SocialAccountId | null;
        readonly platform: Platform | null;
        readonly source: PostSource | null;
        readonly range: Range;
      },
    ) => Effect.Effect<ReadonlyArray<PostHistory>>;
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
  values.some((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;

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
  views: sumGiven(all.map((m) => m.views)),
});

/** The order pages follow: when a post went live, then its target. */
export const byPublication = (a: PostRow, b: PostRow): number =>
  millis(a.publishedAt) - millis(b.publishedAt) ||
  (a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0);

/** A store in memory, for stories and tests. */
export const memorySnapshots = () => {
  const posts = new Map<PostTargetId, PostRow>();
  const held = new Set<PostTargetId>();
  const snapshots = new Map<PostTargetId, Map<number, Snapshot>>();
  const socialAccounts = new Map<SocialAccountId, SocialAccountEntry>();
  const erased = new Set<WorkspaceId>();

  const forgetPostNow = (targetId: PostTargetId) => {
    posts.delete(targetId);
    held.delete(targetId);
    snapshots.delete(targetId);
  };
  const editPost = (targetId: PostTargetId, change: (row: PostRow) => PostRow) => {
    const row = posts.get(targetId);
    if (row !== undefined) posts.set(targetId, change(row));
  };
  const latestOf = (row: PostRow) => (row.latest === null ? [] : [row.latest]);

  return Layer.succeed(Snapshots, {
    putPost: (row) =>
      Effect.sync(() => {
        if (erased.has(row.workspaceId) || posts.has(row.targetId)) return;
        posts.set(row.targetId, {
          ...row,
          source: row.source ?? "peal",
          untracked: null,
          refreshedAt: null,
          latest: null,
        });
        held.add(row.targetId);
      }),
    untrackPost: (targetId, reason) =>
      Effect.sync(() =>
        editPost(targetId, (row) =>
          row.untracked === "removed" ? row : { ...row, untracked: reason },
        ),
      ),
    movePost: (targetId, socialAccountId) =>
      Effect.sync(() => editPost(targetId, (row) => ({ ...row, socialAccountId }))),
    releasePost: (targetId) => Effect.sync(() => void held.delete(targetId)),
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
    thinPost: (targetId) =>
      Effect.sync(() => {
        const series = snapshots.get(targetId);
        if (series === undefined) return;
        const lastOfDay = new Map<string, number>();
        for (const [at, snapshot] of series) {
          const day = calendarDayOf(snapshot.at);
          lastOfDay.set(day, Math.max(lastOfDay.get(day) ?? at, at));
        }
        const kept = new Set(lastOfDay.values());
        for (const at of series.keys()) if (!kept.has(at)) series.delete(at);
      }),
    putSocialAccount: (row) =>
      Effect.sync(() => {
        if (erased.has(row.workspaceId) || socialAccounts.has(row.socialAccountId)) return;
        socialAccounts.set(row.socialAccountId, {
          ...row,
          left: false,
          refreshedAt: null,
          counters: null,
          days: new Map(),
        });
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
        for (const [targetId, row] of posts) {
          if (row.socialAccountId === from) posts.set(targetId, { ...row, socialAccountId: to });
        }
      }),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        socialAccounts.delete(socialAccountId);
        for (const [targetId, row] of posts)
          if (row.socialAccountId === socialAccountId) forgetPostNow(targetId);
      }),
    saveSocialAccount: (socialAccountId, at, metrics) =>
      Effect.sync(() => {
        const entry = socialAccounts.get(socialAccountId);
        if (entry === undefined || entry.left) return;
        // The counters read on a turn are that UTC day's; a day the platform dates itself revises the stored one.
        const today = calendarDayOf(at);
        const blank = (day: DayRow["day"]): DayRow => ({
          day,
          followers: null,
          following: null,
          posts: null,
          views: null,
          reach: null,
        });
        entry.days.set(today, { ...(entry.days.get(today) ?? blank(today)), ...metrics.counters });
        for (const counted of metrics.days) {
          entry.days.set(counted.day, {
            ...(entry.days.get(counted.day) ?? blank(counted.day)),
            views: counted.views,
            reach: counted.reach,
          });
        }
        socialAccounts.set(socialAccountId, {
          ...entry,
          refreshedAt: at,
          counters: metrics.counters,
        });
      }),
    eraseWorkspace: (workspaceId) =>
      Effect.sync(() => {
        erased.add(workspaceId);
        for (const [targetId, row] of posts)
          if (row.workspaceId === workspaceId) forgetPostNow(targetId);
        for (const [socialAccountId, entry] of socialAccounts) {
          if (entry.workspaceId === workspaceId) socialAccounts.delete(socialAccountId);
        }
      }),
    purge: (now) =>
      Effect.sync(() => {
        let removedPosts = 0;
        let removedDays = 0;
        for (const [targetId, row] of posts) {
          if (isExpired(row.platform, row.publishedAt, now)) {
            forgetPostNow(targetId);
            removedPosts++;
          }
        }
        for (const entry of socialAccounts.values()) {
          for (const day of entry.days.keys()) {
            if (isExpired(entry.platform, DateTime.makeUnsafe(`${day}T00:00:00Z`), now)) {
              entry.days.delete(day);
              removedDays++;
            }
          }
        }
        return { posts: removedPosts, days: removedDays };
      }),
    postsOf: (socialAccountId) =>
      Effect.sync(() =>
        posts
          .values()
          .filter((row) => row.socialAccountId === socialAccountId && held.has(row.targetId))
          .map((row) => row.targetId)
          .toArray(),
      ),
    postsIn: (workspaceId) =>
      Effect.sync(() =>
        posts
          .values()
          .filter((row) => row.workspaceId === workspaceId && held.has(row.targetId))
          .map((row) => row.targetId)
          .toArray(),
      ),
    socialAccountsIn: (workspaceId) =>
      Effect.sync(() =>
        socialAccounts
          .values()
          .filter((entry) => entry.workspaceId === workspaceId)
          .map((entry) => entry.socialAccountId)
          .toArray(),
      ),
    activeSocialAccounts: (workspaceId) =>
      Effect.sync(() =>
        socialAccounts
          .values()
          .filter(
            (entry) =>
              !entry.left && (workspaceId === undefined || entry.workspaceId === workspaceId),
          )
          .map(({ socialAccountId, workspaceId: wsId, platform }) => ({
            socialAccountId,
            workspaceId: wsId,
            platform,
          }))
          .toArray(),
      ),
    post: (workspaceId, targetId) =>
      Effect.sync(() => {
        const row = posts.get(targetId);
        if (row === undefined || row.workspaceId !== workspaceId) return Option.none();
        const series = [...(snapshots.get(targetId)?.values() ?? [])].sort(
          (a, b) => millis(a.at) - millis(b.at),
        );
        return Option.some({ ...row, snapshots: series });
      }),
    postByPostId: (workspaceId, postId, socialAccountId) =>
      Effect.sync(() => {
        const matches = [...posts.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              row.postId === postId &&
              (socialAccountId === null || row.socialAccountId === socialAccountId),
          )
          .sort(byPublication);
        const row = matches[0];
        if (row === undefined) return Option.none();
        const series = [...(snapshots.get(row.targetId)?.values() ?? [])].sort(
          (a, b) => millis(a.at) - millis(b.at),
        );
        return Option.some({ ...row, snapshots: series });
      }),
    findByPlatformPost: (socialAccountId, platformPostId) =>
      Effect.sync(() => {
        const row = [...posts.values()].find(
          (each) =>
            each.socialAccountId === socialAccountId && each.platformPostId === platformPostId,
        );
        return row === undefined
          ? Option.none()
          : Option.some({ targetId: row.targetId, source: row.source });
      }),
    likesOf: (socialAccountId, platformPostId) =>
      Effect.sync(() => {
        const row = [...posts.values()].find(
          (each) =>
            each.socialAccountId === socialAccountId && each.platformPostId === platformPostId,
        );
        return row?.latest === null || row === undefined
          ? Option.none()
          : Option.some(row.latest.likes);
      }),
    published: (workspaceId, { socialAccountId, range }, { after, take }) =>
      Effect.sync(() => {
        const from = after === null ? undefined : parseCursor(after);
        const rows = [...posts.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              (socialAccountId === null || row.socialAccountId === socialAccountId) &&
              inRange(calendarDayOf(row.publishedAt), range) &&
              (from === undefined ||
                millis(row.publishedAt) > from.at ||
                (millis(row.publishedAt) === from.at && row.targetId > from.targetId)),
          )
          .sort(byPublication);
        const size = Math.min(take, maxPage);
        const page = rows.slice(0, size);
        const last = page.at(-1);
        return {
          posts: page,
          cursor: rows.length > size && last !== undefined ? cursorOf(last) : null,
        };
      }),
    days: (workspaceId, range) =>
      Effect.sync(() =>
        [...socialAccounts.values()]
          .filter((entry) => entry.workspaceId === workspaceId && !entry.left)
          .sort((a, b) => (a.socialAccountId < b.socialAccountId ? -1 : 1))
          .flatMap((entry) =>
            [...entry.days.values()]
              .filter((day) => inRange(day.day, range))
              .sort((a, b) => (a.day < b.day ? -1 : 1))
              .map((day) => ({
                socialAccountId: entry.socialAccountId,
                platform: entry.platform,
                ...day,
              })),
          ),
      ),
    socialAccount: (workspaceId, socialAccountId, range) =>
      Effect.sync(() => {
        const entry = socialAccounts.get(socialAccountId);
        if (entry === undefined || entry.workspaceId !== workspaceId || entry.left)
          return Option.none();
        const days = [...entry.days.values()]
          .filter((day) => inRange(day.day, range))
          .sort((a, b) => (a.day < b.day ? -1 : 1));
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
        const present = [...socialAccounts.values()].filter(
          (entry) => entry.workspaceId === workspaceId && !entry.left,
        );
        const published = (socialAccountId: SocialAccountId) =>
          [...posts.values()].filter(
            (row) =>
              row.socialAccountId === socialAccountId &&
              inRange(calendarDayOf(row.publishedAt), range) &&
              row.latest !== null,
          );
        const lines = present.map((entry) => ({
          socialAccountId: entry.socialAccountId,
          platform: entry.platform,
          followers: entry.counters?.followers ?? null,
          totals: totalsOf(published(entry.socialAccountId).flatMap(latestOf)),
        }));
        const all = present.flatMap((entry) => published(entry.socialAccountId).flatMap(latestOf));
        return { socialAccounts: lines, totals: totalsOf(all) };
      }),
    delta: (workspaceId, { after, take, platform, socialAccountId }) =>
      Effect.sync(() => {
        const mark = after ?? emptyDeltaWatermark;
        const size = Math.min(Math.max(1, take), maxDeltaPageSize);
        const changedPosts = [...posts.values()]
          .filter(
            (row): row is PostRow & { readonly refreshedAt: DateTime.Utc } =>
              row.workspaceId === workspaceId &&
              row.refreshedAt !== null &&
              (platform === null || row.platform === platform) &&
              (socialAccountId === null || row.socialAccountId === socialAccountId) &&
              (millis(row.refreshedAt) > mark.pAt ||
                (millis(row.refreshedAt) === mark.pAt && row.targetId > mark.pId)),
          )
          .sort(
            (a, b) =>
              millis(a.refreshedAt) - millis(b.refreshedAt) ||
              (a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0),
          );
        const pagePosts = changedPosts.slice(0, size);

        const changedAccounts = [...socialAccounts.values()]
          .filter(
            (
              entry,
            ): entry is SocialAccountEntry & {
              readonly refreshedAt: DateTime.Utc;
              readonly counters: SocialAccountCounters;
            } =>
              entry.workspaceId === workspaceId &&
              !entry.left &&
              entry.refreshedAt !== null &&
              entry.counters !== null &&
              (platform === null || entry.platform === platform) &&
              (socialAccountId === null || entry.socialAccountId === socialAccountId) &&
              (millis(entry.refreshedAt) > mark.aAt ||
                (millis(entry.refreshedAt) === mark.aAt && entry.socialAccountId > mark.aId)),
          )
          .sort(
            (a, b) =>
              millis(a.refreshedAt) - millis(b.refreshedAt) ||
              (a.socialAccountId < b.socialAccountId
                ? -1
                : a.socialAccountId > b.socialAccountId
                  ? 1
                  : 0),
          );
        const pageAccounts = changedAccounts.slice(0, size).map((entry) => ({
          socialAccountId: entry.socialAccountId,
          platform: entry.platform,
          refreshedAt: entry.refreshedAt,
          counters: entry.counters,
        }));

        const lastPost = pagePosts.at(-1);
        const lastAccount = pageAccounts.at(-1);
        const nextMark: DeltaWatermark = {
          pAt: lastPost === undefined ? mark.pAt : millis(lastPost.refreshedAt),
          pId: lastPost === undefined ? mark.pId : lastPost.targetId,
          aAt: lastAccount === undefined ? mark.aAt : millis(lastAccount.refreshedAt),
          aId: lastAccount === undefined ? mark.aId : lastAccount.socialAccountId,
        };
        return {
          posts: pagePosts,
          socialAccounts: pageAccounts,
          cursor: encodeDeltaCursor(nextMark),
          hasMore: changedPosts.length > size || changedAccounts.length > size,
        };
      }),
    postTimelines: (workspaceId, { socialAccountId, platform, source, range }) =>
      Effect.sync(() =>
        [...posts.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              (socialAccountId === null || row.socialAccountId === socialAccountId) &&
              (platform === null || row.platform === platform) &&
              (source === null || row.source === source) &&
              inRange(calendarDayOf(row.publishedAt), range),
          )
          .sort(byPublication)
          .map((row) => ({
            ...row,
            snapshots: [...(snapshots.get(row.targetId)?.values() ?? [])].sort(
              (a, b) => millis(a.at) - millis(b.at),
            ),
          })),
      ),
  });
};

/** A fresh store in memory each time it is built. */
export const MemorySnapshots = Layer.suspend(memorySnapshots);
