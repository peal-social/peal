import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import { FeedAddress } from "./Address.ts";
import type { FeedChanged } from "./ChangeFeed.command.ts";
import { FeedSocialAccount, type FeedStarted, Mode } from "./CreateFeed.command.ts";
import { type Entry, ReadFailure, type ReadFailure as Failure, StopReason } from "./Entry.ts";
import type { FeedMoved } from "./MoveFeed.command.ts";
import type { FeedPaused } from "./PauseFeed.command.ts";
import type { ReadDue } from "./ReadFeed.command.ts";
import type { FeedFailed, FeedRead, ItemsFound } from "./RecordRead.command.ts";
import type { FeedRemoved } from "./RemoveFeed.command.ts";
import type { FeedResumed } from "./ResumeFeed.command.ts";
import type { FeedStopped } from "./StopFeed.command.ts";

// The old server's rules (`domain/feed.ts`, `feed-items.ts` on main).

/** The most posts one feed makes in one read. */
export const maxItemsPerRun = 3;

/** The most posts one feed makes in a UTC day. */
export const maxItemsPerDay = 12;

/** How often a feed is read, plus up to `spread`. */
export const readInterval = Duration.hours(1);

/** How many days a feed may fail before it stops. */
export const maxFailingDays = 7;

/** How many of the items a feed met it keeps, the newest: an item it met no longer can come back older than these. */
export const maxSeen = 500;

// How far reads spread past the interval, so feeds added together are not all read together.
const spread = Duration.minutes(10);

// The longest and shortest a failing feed waits before it is read again.
const shortestWait = Duration.hours(1);
const longestWait = Duration.days(1);
const shortestHostWait = Duration.minutes(10);

export const Status = Schema.Union([
  Schema.TaggedStruct("Active", {}),
  Schema.TaggedStruct("Paused", { pausedAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Stopped", { reason: StopReason, stoppedAt: Schema.DateTimeUtc }),
]);
export type Status = typeof Status.Type;

export const Following = Schema.TaggedStruct("Following", {
  workspaceId: WorkspaceId,
  address: FeedAddress,
  // What the feed calls itself, as its last read said.
  title: Schema.NullOr(Schema.String),
  mode: Mode,
  socialAccounts: Schema.Array(FeedSocialAccount),
  template: Schema.String,
  starter: Starter,
  status: Status,
  // Only items that appeared since then become posts: an item dated before is never made.
  since: Schema.DateTimeUtc,
  // The next read records what the feed holds as `existing`, and makes nothing.
  baseline: Schema.Boolean,
  nextReadAt: Schema.NullOr(Schema.DateTimeUtc),
  // The read under way, by its number, until it is recorded.
  pendingRead: Schema.NullOr(Schema.Int),
  reads: Schema.Int,
  etag: Schema.NullOr(Schema.String),
  lastModified: Schema.NullOr(Schema.String),
  failingSince: Schema.NullOr(Schema.DateTimeUtc),
  lastFailure: Schema.NullOr(ReadFailure),
  // The digests of the items it met, newest last, `maxSeen` at most.
  seen: Schema.Array(Schema.String),
  // How many posts it made on a UTC day, as `2026-11-30`.
  today: Schema.Struct({ day: Schema.String, made: Schema.Int }),
});
export type Following = typeof Following.Type;

export const FeedState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Following,
  Schema.TaggedStruct("Removed", { workspaceId: WorkspaceId }),
]);
export type FeedState = typeof FeedState.Type;

/** The UTC day an instant falls on, as `2026-11-30`. */
export const dayOf = (at: DateTime.Utc): string => DateTime.formatIsoDateUtc(at);

// Up to `spread`, the same for a feed every time: from the characters of its id.
const spreadOf = (feedId: string): Duration.Duration => {
  let sum = 0;
  for (const character of feedId) sum = (sum * 31 + (character.codePointAt(0) ?? 0)) % 1_000_003;
  return Duration.millis(sum % Duration.toMillis(spread));
};

/** When a feed read at `now` is read next. */
export const nextReadAfter = (feedId: string, now: DateTime.Utc): DateTime.Utc =>
  DateTime.addDuration(DateTime.addDuration(now, readInterval), spreadOf(feedId));

const clamp = (
  duration: Duration.Duration,
  minimum: Duration.Duration,
  maximum: Duration.Duration,
) => {
  if (Duration.isLessThan(duration, minimum)) return minimum;
  if (Duration.isGreaterThan(duration, maximum)) return maximum;
  return duration;
};

/**
 * After a failed read at `now`: stopped at once when the host says the
 * feed is gone (410), and once it has failed for `maxFailingDays`
 * (`notAFeed` when what it gave was no feed, `unreachable` otherwise);
 * otherwise read again after the host's wait when it asked for one (ten
 * minutes to a day), else after as long as it has been failing (an hour
 * to a day).
 */
export const afterFailure = (
  failingSince: DateTime.Utc,
  failure: Failure,
  retryAfterMillis: number | null,
  now: DateTime.Utc,
):
  | { readonly _tag: "Stop"; readonly reason: StopReason }
  | { readonly _tag: "Wait"; readonly until: DateTime.Utc } => {
  if (failure === "gone") return { _tag: "Stop", reason: "gone" };
  const failedFor = DateTime.distance(failingSince, now);
  if (Duration.isGreaterThanOrEqualTo(failedFor, Duration.days(maxFailingDays))) {
    return {
      _tag: "Stop",
      reason: failure === "notAFeed" || failure === "tooLarge" ? "notAFeed" : "unreachable",
    };
  }
  const wait =
    retryAfterMillis === null
      ? clamp(failedFor, shortestWait, longestWait)
      : clamp(Duration.millis(retryAfterMillis), shortestHostWait, longestWait);
  return { _tag: "Wait", until: DateTime.addDuration(now, wait) };
};

const millisOf = (item: Entry): number =>
  item.publishedAt === null ? 0 : DateTime.toEpochMillis(item.publishedAt);

// Oldest first: by date when every item has one, else the document's order
// reversed, as feeds list their newest first.
const oldestFirst = (items: ReadonlyArray<Entry>): ReadonlyArray<Entry> => {
  const reversed = items.toReversed();
  return reversed.every((item) => item.publishedAt !== null)
    ? reversed.toSorted((left, right) => millisOf(left) - millisOf(right))
    : reversed;
};

export interface NewItems {
  readonly make: ReadonlyArray<Entry>;
  readonly tooMany: ReadonlyArray<Entry>;
}

/**
 * What a read's items become: those the feed has not met and, when they
 * carry a date, dated `since` or later, oldest first, `maxItemsPerRun` at
 * most and no more than the day leaves after `madeToday`; the rest of them
 * are too many, and never come back. Each item once, the first of a digest
 * kept.
 */
export const newItems = (
  items: ReadonlyArray<Entry>,
  seen: ReadonlyArray<string>,
  since: DateTime.Utc,
  madeToday: number,
): NewItems => {
  const met = new Set(seen);
  const fresh = oldestFirst(
    items.filter((item) => {
      if (met.has(item.digest)) return false;
      met.add(item.digest);
      return item.publishedAt === null || !DateTime.isLessThan(item.publishedAt, since);
    }),
  );
  const room = Math.max(0, Math.min(maxItemsPerRun, maxItemsPerDay - madeToday));
  return { make: fresh.slice(0, room), tooMany: fresh.slice(room) };
};

/** The digests a read held, each once, in its order. */
export const distinctDigests = (items: ReadonlyArray<Entry>): ReadonlyArray<string> => [
  ...new Set(items.map((item) => item.digest)),
];

const following = (s: FeedState, f: (feed: Following) => FeedState): FeedState =>
  s._tag === "Following" ? f(s) : s;

/** A read starts fresh: what the feed holds now is met, never made. */
const restarted = (feed: Following, at: DateTime.Utc): Following => ({
  ...feed,
  status: { _tag: "Active" },
  since: at,
  baseline: true,
  nextReadAt: at,
  pendingRead: null,
  failingSince: null,
  lastFailure: null,
});

// Folding the feed's events. The aggregate and its view share these.
export const fold = {
  FeedStarted: (_: FeedState, e: FeedStarted, at: DateTime.Utc): FeedState => ({
    _tag: "Following",
    workspaceId: e.workspaceId,
    address: e.address,
    title: null,
    mode: e.mode,
    socialAccounts: e.socialAccounts,
    template: e.template,
    starter: e.starter,
    status: { _tag: "Active" },
    since: at,
    baseline: true,
    nextReadAt: at,
    pendingRead: null,
    reads: 0,
    etag: null,
    lastModified: null,
    failingSince: null,
    lastFailure: null,
    seen: [],
    today: { day: dayOf(at), made: 0 },
  }),
  FeedChanged: (s: FeedState, e: FeedChanged): FeedState =>
    following(s, (feed) => ({
      ...feed,
      mode: e.mode,
      socialAccounts: e.socialAccounts,
      template: e.template,
    })),
  FeedMoved: (s: FeedState, e: FeedMoved, at: DateTime.Utc): FeedState =>
    following(s, (feed) => {
      const moved = { ...feed, address: e.address, title: null, etag: null, lastModified: null };
      return feed.status._tag === "Active"
        ? restarted(moved, at)
        : { ...moved, failingSince: null, lastFailure: null };
    }),
  FeedPaused: (s: FeedState, _: FeedPaused, at: DateTime.Utc): FeedState =>
    following(s, (feed) => ({
      ...feed,
      status: { _tag: "Paused", pausedAt: at },
      nextReadAt: null,
      pendingRead: null,
    })),
  FeedResumed: (s: FeedState, e: FeedResumed, at: DateTime.Utc): FeedState =>
    following(s, (feed) => restarted({ ...feed, starter: e.starter ?? feed.starter }, at)),
  FeedRemoved: (s: FeedState, _: FeedRemoved): FeedState =>
    s._tag === "Following" ? { _tag: "Removed", workspaceId: s.workspaceId } : s,
  ReadDue: (s: FeedState, e: ReadDue): FeedState =>
    following(s, (feed) => ({ ...feed, pendingRead: e.read, reads: e.read })),
  FeedRead: (s: FeedState, e: FeedRead): FeedState =>
    following(s, (feed) => ({
      ...feed,
      title: e.title ?? feed.title,
      etag: e.validators === null ? feed.etag : e.validators.etag,
      lastModified: e.validators === null ? feed.lastModified : e.validators.lastModified,
      failingSince: null,
      lastFailure: null,
      baseline: false,
      pendingRead: null,
      nextReadAt: e.nextReadAt,
    })),
  FeedFailed: (s: FeedState, e: FeedFailed): FeedState =>
    following(s, (feed) => ({
      ...feed,
      failingSince: e.failingSince,
      lastFailure: e.failure,
      pendingRead: null,
      nextReadAt: e.nextReadAt,
    })),
  ItemsFound: (s: FeedState, e: ItemsFound, at: DateTime.Utc): FeedState =>
    following(s, (feed) => {
      const day = dayOf(at);
      const met = [...e.make.map((item) => item.digest), ...e.skipped.map((item) => item.digest)];
      return {
        ...feed,
        seen: [...feed.seen.filter((digest) => !met.includes(digest)), ...met].slice(-maxSeen),
        today: { day, made: (feed.today.day === day ? feed.today.made : 0) + e.make.length },
      };
    }),
  FeedStopped: (s: FeedState, e: FeedStopped, at: DateTime.Utc): FeedState =>
    following(s, (feed) =>
      feed.status._tag === "Stopped"
        ? feed
        : {
            ...feed,
            status: { _tag: "Stopped", reason: e.reason, stoppedAt: at },
            nextReadAt: null,
            pendingRead: null,
          },
    ),
};

const feedStatusOf = (s: FeedState): "active" | "paused" | "stopped" => {
  if (s._tag !== "Following") return "stopped";
  if (s.status._tag === "Active") return "active";
  if (s.status._tag === "Paused") return "paused";
  return "stopped";
};

/** Where a feed stands, as its commands answer. */
export const standingOf = (s: FeedState) => ({
  status: feedStatusOf(s),
});
