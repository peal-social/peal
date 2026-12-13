import * as DateTime from "effect/DateTime";

// From packages/peal-server/src/analytics/domain/collection-schedule.ts and
// tracked-channel.ts on main. The old hourly crons became one deadline per
// tracked thing; a refresh is due on its social account's slot, never between.

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/** How long after it went live a post is refreshed every hour, when its metrics move most. */
export const hourlyFor = 48 * hour;

/** How long after it went live a post is refreshed at all: daily after the first 48 hours, until then. */
export const refreshedFor = 30 * day;

/**
 * How long past its window a post whose refreshes kept being put off is
 * still tried: its metrics have long stopped moving by then.
 */
export const overdueAfter = day;

/** How long a refresh the platform put off (rate limit, outage, gate busy) waits. */
export const putOffFor = hour;

/**
 * How long a first refresh waits, before it is armed, for its ledger to
 * write the row it saves into; past it, it is armed anyway, and a reading
 * that finds no row is kept at the next turn.
 */
export const ledgerWait = "1 minute";

/** How often a social account is refreshed, and how long one turned off or unreadable for now waits. */
export const socialAccountEvery = day;

/** How long a social account Peal reads nothing on waits before it is asked again: a later release may read it. */
export const unsupportedEvery = 7 * day;

/**
 * The minute past each hour a social account's posts are refreshed on, from 0
 * to 29, drawn from its id (FNV-1a), so the social accounts' refreshes spread over
 * the half hour instead of all starting at once. Its own refresh comes 30
 * minutes later: the two never share a minute.
 */
export const postMinuteOf = (socialAccountId: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < socialAccountId.length; i++) {
    hash ^= socialAccountId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 30;
};

/** The minute past each hour a social account is refreshed on: half an hour off its posts'. */
export const socialAccountMinuteOf = (socialAccountId: string): number =>
  postMinuteOf(socialAccountId) + 30;

/** The first instant at or after `instant` that falls on `minuteOfHour`, to the second. */
export const slotAtOrAfter = (instant: DateTime.Utc, minuteOfHour: number): DateTime.Utc => {
  const millis = DateTime.toEpochMillis(instant);
  const candidate = Math.floor(millis / hour) * hour + minuteOfHour * minute;
  return DateTime.makeUnsafe(candidate >= millis ? candidate : candidate + hour);
};

const plus = (instant: DateTime.Utc, millis: number): DateTime.Utc =>
  DateTime.makeUnsafe(DateTime.toEpochMillis(instant) + millis);

/** The end of a post's window: no refresh is due after it. */
export const windowEnd = (publishedAt: DateTime.Utc): DateTime.Utc =>
  plus(publishedAt, refreshedFor);

/** A post's first refresh: its social account's first slot once it went live, which gives the metrics it started from. */
export const firstPostRefresh = (
  publishedAt: DateTime.Utc,
  socialAccountId: string,
): DateTime.Utc => slotAtOrAfter(publishedAt, postMinuteOf(socialAccountId));

/**
 * When a post is refreshed next, after the refresh due at `due` took its
 * turn: an hour later while it is younger than 48 hours, a day later
 * after, and a last time at the end of its window. Null after that last
 * time. Counted from the turn's due time, never from when it ran, so the
 * schedule never drifts.
 */
export const nextPostRefresh = (
  publishedAt: DateTime.Utc,
  due: DateTime.Utc,
  socialAccountId: string,
): DateTime.Utc | null => {
  const end = publishedAt.pipe(windowEnd, DateTime.toEpochMillis);
  const at = DateTime.toEpochMillis(due);
  if (at >= end) return null;
  const step = at - DateTime.toEpochMillis(publishedAt) < hourlyFor ? hour : day;
  return slotAtOrAfter(
    DateTime.makeUnsafe(Math.min(at + step, end)),
    postMinuteOf(socialAccountId),
  );
};

/** A put-off refresh's next try: the social account's next slot. */
export const putOff = (due: DateTime.Utc): DateTime.Utc => plus(due, putOffFor);

/** Whether a post's refresh due at `due` comes so late past its window that the post is no longer tried. */
export const isOverdue = (publishedAt: DateTime.Utc, due: DateTime.Utc): boolean =>
  DateTime.toEpochMillis(due) >= publishedAt.pipe(windowEnd, DateTime.toEpochMillis) + overdueAfter;

/** A social account's first refresh: its first slot once it is tracked. */
export const firstSocialAccountRefresh = (
  trackedAt: DateTime.Utc,
  socialAccountId: string,
): DateTime.Utc => slotAtOrAfter(trackedAt, socialAccountMinuteOf(socialAccountId));

const socialAccountRefreshDelay: Readonly<
  Record<"counted" | "empty" | "paused" | "unpaid" | "putOff" | "unsupported", number>
> = {
  counted: socialAccountEvery,
  empty: socialAccountEvery,
  paused: socialAccountEvery,
  unpaid: socialAccountEvery,
  putOff: putOffFor,
  unsupported: unsupportedEvery,
};

/** When a social account is refreshed next, after its turn due at `due` ended as `result` says. */
export const nextSocialAccountRefresh = (
  due: DateTime.Utc,
  result: "counted" | "empty" | "paused" | "unpaid" | "putOff" | "unsupported",
): DateTime.Utc => plus(due, socialAccountRefreshDelay[result]);

/** Whether two instants are the same. */
export const same = (a: DateTime.Utc | null, b: DateTime.Utc | null): boolean =>
  a !== null && b !== null && DateTime.toEpochMillis(a) === DateTime.toEpochMillis(b);
