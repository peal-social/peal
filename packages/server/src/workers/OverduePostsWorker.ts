import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import { OperationalStore } from "../db/OperationalStore.ts";
import { orElseWarnWorkerFailure, overduePosts } from "./WorkerMetrics.ts";

const OVERDUE_AFTER = Duration.minutes(10);

/** Counts the scheduled posts that should have gone out and didn't. It changes nothing. */
export const runOverduePostsOnce: Effect.Effect<void, never, OperationalStore> = Effect.gen(
  function* () {
    const store = yield* OperationalStore;
    const maybeOverdue = yield* store
      .countOverdueJobs("publishPost", Duration.toMillis(OVERDUE_AFTER))
      .pipe(
        Effect.asSome,
        orElseWarnWorkerFailure({
          fallback: Option.none,
          message: "Failed to count overdue scheduled posts",
          operation: "count_overdue_posts",
          worker: "overdue-posts",
        }),
      );
    // The gauge keeps its last value: a 0 would say that nothing is late.
    if (Option.isNone(maybeOverdue)) {
      return;
    }

    const { count, oldestOverdueMs } = maybeOverdue.value;
    yield* Metric.update(overduePosts, count);

    if (count > 0) {
      // Peal Cloud's monitor matches this message word for word.
      yield* Effect.logWarning("Scheduled posts are overdue").pipe(
        Effect.annotateLogs({ oldestOverdueMs, overdueCount: count, worker: "overdue-posts" }),
      );
    }
  },
);
