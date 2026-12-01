import { DateTime, Duration } from "effect";
import type { Target } from "peal-domain-publishing/Post/Target";

import { reasonWordOf } from "#posts/shapes.ts";

// A target's calls to its platform, as a post's page lists them: each
// attempt of each round and part, when it started, how it ended and when
// it was tried again. The model keeps them on the target itself, the
// round's only: a retry starts a new round with none.

/** One attempt to send a part, as its page lists it. */
export interface Attempt {
  readonly round: number;
  /** The part's place, from 0 for the post itself. */
  readonly part: number;
  readonly attempt: number;
  readonly startedAt: DateTime.Utc;
  /**
   * How it ended, by the catalogue's `PostDetail.result` words: published,
   * unconfirmed, the target's failure reason, or `sending` while the call
   * runs.
   */
  readonly result: string;
  /** When it was tried again, for a call the platform refused for a while. */
  readonly retryAt: DateTime.Utc | null;
}

// How a refused call ended, by the reason the target failed with where it
// stopped there, else the kind of refusal the platform gave.
const refusedAs = (refusal: string, target: Target, last: boolean): string => {
  if (last && target.status._tag === "Failed") {
    return reasonWordOf(target.status.reason);
  }

  switch (refusal) {
    case "RateLimited": {
      return "rateLimited";
    }

    case "TokenExpired": {
      return "tokenExpired";
    }

    case "MediaRejected": {
      return "mediaRejected";
    }

    case "BadRequest": {
      return "contentRejected";
    }

    default: {
      return "unavailable";
    }
  }
};

/** Every attempt of the target's round, in the order they were made. */
export const attemptsOf = (target: Target): readonly Attempt[] =>
  target.calls.map((call, index): Attempt => {
    const last = index === target.calls.length - 1;
    const { after, outcome } = call;

    const result = (() => {
      if (outcome === null) {
        return "sending";
      }

      if (outcome._tag === "Live") {
        return "published";
      }

      return outcome._tag === "Unknown"
        ? "unconfirmed"
        : refusedAs(outcome.refusal, target, last);
    })();

    return {
      attempt: call.attempt,
      part: call.part,
      result,
      retryAt:
        after?._tag === "Retry"
          ? DateTime.addDuration(
              call.startedAt,
              Duration.millis(after.delayMillis)
            )
          : null,
      round: call.round,
      startedAt: call.startedAt,
    };
  });
