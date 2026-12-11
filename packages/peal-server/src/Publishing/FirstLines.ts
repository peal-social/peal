import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { fillFirstLines } from "peal-domain-publishing/Post/FillFirstLines";

/**
 * The `postFirstLines` job: fills the posts index's first lines kept
 * before it kept them (`fillFirstLines`), each from the post as it stands
 * (`PostSnapshot`, the aggregate itself, with no view lag). Run every ten
 * minutes on every deploy until no row is left, then one empty read of
 * the index; it logs only a run that filled or failed something, by
 * count, never a post's text.
 */
export const fillPostFirstLines = (_now: DateTime.Utc) =>
  Effect.gen(function* () {
    const internal = yield* PublishingInternalApi.Client;
    const run = yield* fillFirstLines((postId) =>
      internal.PostSnapshot({ postId }).pipe(Effect.orDie),
    );
    if (run.filled > 0) {
      yield* Effect.logInfo("The posts index's first lines were filled").pipe(
        Effect.annotateLogs({ filled: run.filled }),
      );
    }
    if (run.failed > 0) {
      yield* Effect.logWarning("Some posts' first lines could not be filled yet").pipe(
        Effect.annotateLogs({ failed: run.failed }),
      );
    }
  });
