import * as DateTime from "effect/DateTime";

// From packages/peal-server/src/analytics/domain/collection-schedule.ts and
// tracked-channel.ts on main. The old hourly crons became one deadline per
// tracked thing; a refresh is due on its account's slot, never between.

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

/** How often an account is refreshed, and how long one turned off or unreadable for now waits. */
export const accountEvery = day;

/** How long an account Peal reads nothing on waits before it is asked again: a later release may read it. */
export const unsupportedEvery = 7 * day;

/**
 * The minute past each hour an account's posts are refreshed on, from 0
 * to 29, drawn from its id (FNV-1a), so the accounts' refreshes spread over
 * the half hour instead of all starting at once. Its own refresh comes 30
 * minutes later: the two never share a minute.
 */
export const postMinuteOf = (accountId: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < accountId.length; i++) {
    hash ^= accountId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 30;
};

/** The minute past each hour an account is refreshed on: half an hour off its posts'. */
export const accountMinuteOf = (accountId: string): number => postMinuteOf(accountId) + 30;

/** The first instant at or after `instant` that falls on `minuteOfHour`, to the second. */
export const slotAtOrAfter = (instant: DateTime.Utc, minuteOfHour: number): DateTime.Utc => {
  const millis = DateTime.toEpochMillis(instant);
  const candidate = Math.floor(millis / hour) * hour + minuteOfHour * minute;
  return DateTime.makeUnsafe(candidate >= millis ? candidate : candidate + hour);
};

const plus = (instant: DateTime.Utc, millis: number): DateTime.Utc =>
  DateTime.makeUnsafe(DateTime.toEpochMillis(instant) + millis);

/** The end of a post's window: no refresh is due after it. */
export const windowEnd = (publishedAt: DateTime.Utc): DateTime.Utc => plus(publishedAt, refreshedFor);

/** A post's first refresh: its account's first slot once it went live, which gives the metrics it started from. */
export const firstPostRefresh = (publishedAt: DateTime.Utc, accountId: string): DateTime.Utc =>
  slotAtOrAfter(publishedAt, postMinuteOf(accountId));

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
  accountId: string,
): DateTime.Utc | null => {
  const end = DateTime.toEpochMillis(windowEnd(publishedAt));
  const at = DateTime.toEpochMillis(due);
  if (at >= end) return null;
  const step = at - DateTime.toEpochMillis(publishedAt) < hourlyFor ? hour : day;
  return slotAtOrAfter(DateTime.makeUnsafe(Math.min(at + step, end)), postMinuteOf(accountId));
};

/** A put-off refresh's next try: the account's next slot. */
export const putOff = (due: DateTime.Utc): DateTime.Utc => plus(due, putOffFor);

/** Whether a post's refresh due at `due` comes so late past its window that the post is no longer tried. */
export const isOverdue = (publishedAt: DateTime.Utc, due: DateTime.Utc): boolean =>
  DateTime.toEpochMillis(due) >= DateTime.toEpochMillis(windowEnd(publishedAt)) + overdueAfter;

/** An account's first refresh: its first slot once it is tracked. */
export const firstAccountRefresh = (trackedAt: DateTime.Utc, accountId: string): DateTime.Utc =>
  slotAtOrAfter(trackedAt, accountMinuteOf(accountId));

/** When an account is refreshed next, after its turn due at `due` ended as `result` says. */
export const nextAccountRefresh = (
  due: DateTime.Utc,
  result: "counted" | "empty" | "paused" | "unpaid" | "putOff" | "unsupported",
): DateTime.Utc => {
  switch (result) {
    case "putOff":
      return plus(due, putOffFor);
    case "unsupported":
      return plus(due, unsupportedEvery);
    default:
      return plus(due, accountEvery);
  }
};

/** Whether two instants are the same. */
export const same = (a: DateTime.Utc | null, b: DateTime.Utc | null): boolean =>
  a !== null && b !== null && DateTime.toEpochMillis(a) === DateTime.toEpochMillis(b);
