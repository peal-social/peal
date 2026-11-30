import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";

// From packages/peal-server/src/engagement/domain/collection-schedule.ts
// and engagement-retention.ts on main. The data-processing registry, the
// privacy policy and the docs' Inbox page state these: change them together.

/** How long after a post went live its comments are read. */
export const windowDays = 30;

/** How long a thread, its comments and its replies are kept once its reading ended. */
export const keptAfterReadingDays = 30;

/** How long a read the platform or the database put off waits before the thread is due again. */
export const putOffFor = Duration.minutes(30);

/** How often a thread is read: at every sweep for a day, hourly for a week, then every six hours. */
export const intervalOf = (publishedAt: DateTime.Utc, now: DateTime.Utc): Duration.Duration => {
  const age = DateTime.toEpochMillis(now) - DateTime.toEpochMillis(publishedAt);
  if (age < Duration.toMillis(Duration.days(1))) return Duration.minutes(10);
  if (age < Duration.toMillis(Duration.days(7))) return Duration.hours(1);
  return Duration.hours(6);
};

/** When a thread read at `now` is due again. */
export const nextReadOf = (publishedAt: DateTime.Utc, now: DateTime.Utc): DateTime.Utc =>
  DateTime.addDuration(now, intervalOf(publishedAt, now));

/** When a post's comments stop being read. */
export const windowEndOf = (publishedAt: DateTime.Utc): DateTime.Utc =>
  DateTime.addDuration(publishedAt, Duration.days(windowDays));

/** When an ended thread is removed, with its comments and replies. */
export const removalOf = (endedAt: DateTime.Utc): DateTime.Utc =>
  DateTime.addDuration(endedAt, Duration.days(keptAfterReadingDays));
