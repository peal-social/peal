import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { PostId } from "peal-domain-shared/Post.id";
import { firstLineOf } from "./FirstLine.ts";
import { PostIndex } from "./PostIndex.ts";
import type { PostState } from "./PostState.ts";

/** How many rows a round reads. */
export const firstLinesBatch = 50;

/** How many posts a round reads at once. */
export const firstLinesConcurrency = 4;

/** The most rows one run looks at: the next run goes on from the first left. */
export const firstLinesPerRun = 1000;

/** What a run did: the first lines it wrote, and the rows it left (a post gone, or written since). */
export interface FirstLinesRun {
  readonly filled: number;
  readonly left: number;
}

/**
 * Fills the first line of the rows the index kept before it kept first
 * lines, from each post as it stands (`read`), a round of
 * `firstLinesBatch` at a time, `firstLinesConcurrency` reads at once.
 * Each write is conditional (`learnFirstLine`): a row deleted meanwhile is
 * not brought back, and one a live edit wrote keeps that edit. A post
 * erased or deleted has no row, or no text to read, and is left. Safe to
 * run again and again: with nothing left to fill, a run is one read of the
 * index that finds nothing. A post that fails to be read is left to the
 * next run.
 */
export const fillFirstLines = (read: (postId: PostId) => Effect.Effect<PostState>) =>
  Effect.gen(function* () {
    const index = yield* PostIndex;
    const learn = (postId: PostId) =>
      read(postId).pipe(
        Effect.flatMap((state) =>
          state._tag === "Created"
            ? index.learnFirstLine(postId, firstLineOf(state.content))
            : Effect.succeed(false),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("A post's first line could not be read", cause).pipe(
            Effect.annotateLogs({ postId }),
            Effect.as(false),
          ),
        ),
      );
    let after = Option.none<PostId>();
    let filled = 0;
    let looked = 0;
    while (looked < firstLinesPerRun) {
      const ids = yield* index.unknownFirstLines(after, firstLinesBatch);
      if (ids.length === 0) break;
      const wrote = yield* Effect.forEach(ids, learn, { concurrency: firstLinesConcurrency });
      filled += wrote.filter(Boolean).length;
      looked += ids.length;
      after = Option.fromUndefinedOr(ids.at(-1));
      if (ids.length < firstLinesBatch) break;
    }
    return { filled, left: looked - filled } satisfies FirstLinesRun;
  });
