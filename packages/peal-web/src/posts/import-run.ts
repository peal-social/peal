import { Duration, Effect, Option, Schedule } from "effect";
import type { Progress } from "peal-domain-publishing/Import/ImportState";

/** How long the page follows an import before saying it cannot tell. */
export const importFollowFor = Duration.minutes(2);

/** How often the page reads an import's progress while it runs. */
export const importReadEvery = Duration.millis(500);

type Accepted = Extract<Progress, { readonly _tag: "Accepted" }>;

const notYet = { _tag: "NotYet" } as const;

/**
 * An import's progress once every row has its outcome, read again every
 * `every` until then, one read at a time, for `within` at most: none when
 * it never finished, or was never accepted.
 */
export const progressWhenDone = <E, R>(
  read: Effect.Effect<Progress | null, E, R>,
  every: Duration.Input,
  within: Duration.Input,
): Effect.Effect<Option.Option<Accepted>, E, R> =>
  read.pipe(
    Effect.flatMap((progress) =>
      progress?._tag === "Accepted" && progress.done
        ? Effect.succeed(progress)
        : Effect.fail(notYet),
    ),
    Effect.retry({
      schedule: Schedule.spaced(every),
      while: (failure) => failure === notYet,
    }),
    Effect.timeoutOption(within),
    Effect.catchIf(
      (failure): failure is typeof notYet => failure === notYet,
      () => Effect.succeedNone,
    ),
  );
