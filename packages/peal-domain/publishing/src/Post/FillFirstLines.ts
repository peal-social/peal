import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type { PostId } from "peal-domain-shared/Post.id";
import { firstLineOf } from "./FirstLine.ts";
import { PostIndex } from "./PostIndex.ts";
import type { PostState } from "./PostState.ts";

/** How many rows a round reads. */
export const firstLinesBatch = 50;

/** How many posts a round reads at once. */
export const firstLinesConcurrency = 4;

/** The most rows one run writes: the next run goes on from the first left. */
export const firstLinesPerRun = 1000;

/**
 * What a run did: the first lines it wrote (a post with no text, or gone,
 * written as none), the rows it found written since or deleted, and the
 * posts it could not read, left to the next run.
 */
export interface FirstLinesRun {
  readonly filled: number;
  readonly passed: number;
  readonly failed: number;
}

/** What a failure is, by its tag: never its message, which may hold a post's text. */
const tagOf = (cause: Cause.Cause<unknown>): string => {
  const failure = Cause.squash(cause);
  return Predicate.isObjectOrArray(failure) && Predicate.hasProperty(failure, "_tag")
    ? String(failure._tag)
    : "unknown";
};

/**
 * Fills the first line of the rows the index kept before it kept first
 * lines, from each post as it stands (`read`), a round of
 * `firstLinesBatch` at a time, `firstLinesConcurrency` reads at once.
 * Each write is conditional (`learnFirstLine`): a row deleted meanwhile is
 * not brought back, and one a live edit wrote keeps that edit. A post with
 * no text to read (deleted, or gone) is written as having none: its row
 * goes with the post, or a later edit writes it. A post that fails to be
 * read or written is logged by id and the failure's tag only, and left to
 * the next run; the run goes on past it, so failures never hold back the
 * rows after them. Safe to run again and again: with nothing left to
 * fill, a run is one read of the index that finds nothing.
 *
 * After a rollback to a server that keeps no first line, then forward
 * again, the rows the old server wrote meanwhile say they are known with
 * none: run `UPDATE publishing.posts SET first_line_known = false` once,
 * and this fills them again.
 */
export const fillFirstLines = (read: (postId: PostId) => Effect.Effect<PostState>) =>
  Effect.gen(function* () {
    const index = yield* PostIndex;
    const learn = (postId: PostId) =>
      read(postId).pipe(
        Effect.flatMap((state) =>
          index.learnFirstLine(
            postId,
            state._tag === "Created" ? firstLineOf(state.content) : null,
          ),
        ),
        Effect.map((wrote) => (wrote ? ("filled" as const) : ("passed" as const))),
        Effect.catchCause((cause) =>
          Effect.logWarning("A post's first line could not be filled").pipe(
            Effect.annotateLogs({ postId, error: tagOf(cause) }),
            Effect.as("failed" as const),
          ),
        ),
      );
    let after = Option.none<PostId>();
    const run = { filled: 0, passed: 0, failed: 0 };
    while (run.filled < firstLinesPerRun) {
      const ids = yield* index.unknownFirstLines(after, firstLinesBatch);
      if (ids.length === 0) break;
      const outcomes = yield* Effect.forEach(ids, learn, { concurrency: firstLinesConcurrency });
      for (const outcome of outcomes) run[outcome] += 1;
      after = Option.fromUndefinedOr(ids.at(-1));
      if (ids.length < firstLinesBatch) break;
    }

    return run satisfies FirstLinesRun;
  });
