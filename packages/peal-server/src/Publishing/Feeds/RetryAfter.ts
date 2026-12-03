import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";

// Values above this are epoch seconds rather than a wait: a billion
// seconds is more than 31 years.
const epochSecondsFrom = 1_000_000_000;

const numberPattern = /^\d+(?:\.\d+)?$/u;

// A wait in seconds, an instant in epoch seconds, or an HTTP date.
const untilValue = (value: string, now: DateTime.Utc): Option.Option<Duration.Duration> => {
  const trimmed = value.trim();
  if (numberPattern.test(trimmed)) {
    const seconds = Number(trimmed);
    return Option.some(
      seconds >= epochSecondsFrom
        ? DateTime.distance(now, DateTime.makeUnsafe(seconds * 1000))
        : Duration.seconds(seconds),
    );
  }
  return DateTime.make(trimmed).pipe(
    Option.map((at) => DateTime.distance(now, DateTime.toUtc(at))),
  );
};

/**
 * How long a host asked to wait before trying again, from its answer's
 * headers (names in lower case), if it said: `Retry-After` first, then a
 * rate limit's reset time. A time already past is no wait. Ported from
 * the old server's `retry-after.ts`.
 */
export const retryAfterOf = (
  headers: Readonly<Record<string, string>>,
  now: DateTime.Utc,
): Option.Option<Duration.Duration> => {
  for (const name of ["retry-after", "x-ratelimit-reset", "ratelimit-reset"]) {
    const wait = Option.fromUndefinedOr(headers[name]).pipe(
      Option.flatMap((value) => untilValue(value, now)),
    );
    if (Option.isSome(wait)) return Option.some(Duration.max(wait.value, Duration.zero));
  }
  return Option.none();
};
