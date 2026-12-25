import { DefectTag } from "alchemy/Workers/ObjectHost";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

/**
 * Maximum deliveries coalesced into a single view `receive` transaction.
 * Caps lock hold time and memory per commit while collapsing concurrent write bursts.
 */
export const MAX_COALESCED_DELIVERIES = 256;

const VIEW_CLASS_PATTERN = /View(?:V\d+)?$/u;

/** Whether `classKey` names a hosted domain view class (excluding run/policy/projection classes). */
export const isViewClassName = (classKey: string): boolean => VIEW_CLASS_PATTERN.test(classKey);

const isReceiveArgs = Schema.is(Schema.Tuple([Schema.String, Schema.Array(Schema.Unknown)]));
const isRevisionDelivery = Schema.is(
  Schema.Struct({ revision: Schema.Record(Schema.String, Schema.Unknown) }),
);
const isReportedDefect = Schema.is(Schema.Struct({ [DefectTag]: Schema.Unknown }));

type BatchOutcome<E> =
  | { readonly _tag: "Result"; readonly exit: Exit.Exit<unknown, E> }
  | { readonly _tag: "Retry" };

interface PendingEntry<E> {
  readonly args: readonly [string, readonly unknown[]];
  readonly deliveries: readonly unknown[];
  readonly done: Deferred.Deferred<BatchOutcome<E>>;
  cancelled: boolean;
}

interface PendingBatch<E> {
  readonly entries: PendingEntry<E>[];
  readonly key: string;
  deliveryCount: number;
  sealed: boolean;
}

interface ViewLane<E> {
  open: PendingBatch<E> | undefined;
  readonly turn: Semaphore.Semaphore;
  users: number;
}

export interface ViewDeliveryBatcherOptions {
  readonly maxDeliveries?: number;
}

export interface ViewDeliveryBatcher<E> {
  readonly activeLaneCount: () => number;
  readonly receive: (
    fullId: string,
    args: readonly unknown[],
    call: (args: readonly unknown[]) => Effect.Effect<unknown, E>,
  ) => Effect.Effect<unknown, E>;
}

/**
 * Coalesces concurrent `receive(key, deliveries)` calls targeting the same view object while a
 * prior `receive` holds that view's lane, forwarding one combined delivery array so the view
 * folds all queued deliveries in a single storage transaction and snapshot write.
 *
 * Guarantees preserved:
 * - Arrival order across coalesced deliveries, capped overflow batches, and revision deliveries
 *   during normal execution (if a queued leader is interrupted before its batch runs or during
 *   fallback replay, its non-cancelled joiners re-submit at the tail of the lane).
 * - Revisions are never merged with regular deliveries; they seal any open batch and run alone
 *   on the same FIFO lane semaphore.
 * - Failure isolation: if a coalesced multi-caller batch fails or returns a reported defect
 *   (`DefectTag`), each non-cancelled caller is replayed individually in arrival order under the
 *   same permit so one bad delivery cannot drop or corrupt its siblings.
 * - Interruption safety: cancelling a leader wakes waiting joiners to re-submit cleanly;
 *   cancelling a joiner before the batch starts omits its deliveries from the batch.
 */
export const makeViewDeliveryBatcher = <E>(
  options: ViewDeliveryBatcherOptions = {},
): ViewDeliveryBatcher<E> => {
  const maxDeliveries = Math.max(1, Math.trunc(options.maxDeliveries ?? MAX_COALESCED_DELIVERIES));
  const lanes = new Map<string, ViewLane<E>>();

  const acquireLane = (fullId: string): ViewLane<E> => {
    let lane = lanes.get(fullId);
    if (lane === undefined) {
      lane = { open: undefined, turn: Semaphore.makeUnsafe(1), users: 0 };
      lanes.set(fullId, lane);
    }
    lane.users += 1;

    return lane;
  };

  const releaseLane = (fullId: string, lane: ViewLane<E>): void => {
    lane.users -= 1;
    if (lane.users === 0 && lane.open === undefined && lanes.get(fullId) === lane) {
      lanes.delete(fullId);
    }
  };

  const runAlone = (
    fullId: string,
    args: readonly [string, readonly unknown[]],
    call: (args: readonly unknown[]) => Effect.Effect<unknown, E>,
  ): Effect.Effect<unknown, E> =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const lane = acquireLane(fullId);
        if (lane.open !== undefined) {
          lane.open.sealed = true;
          lane.open = undefined;
        }

        return lane;
      }),
      (lane) => lane.turn.withPermit(call(args)),
      (lane) => Effect.sync(() => releaseLane(fullId, lane)),
    );

  const runAsLeader = (
    fullId: string,
    key: string,
    args: readonly [string, readonly unknown[]],
    deliveries: readonly unknown[],
    call: (args: readonly unknown[]) => Effect.Effect<unknown, E>,
    retry: () => Effect.Effect<unknown, E>,
  ): Effect.Effect<unknown, E> =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const lane = acquireLane(fullId);
        const selfEntry: PendingEntry<E> = {
          args,
          cancelled: false,
          deliveries,
          done: Deferred.makeUnsafe<BatchOutcome<E>>(),
        };
        const batch: PendingBatch<E> = {
          deliveryCount: deliveries.length,
          entries: [selfEntry],
          key,
          sealed: false,
        };
        if (lane.open !== undefined) {
          lane.open.sealed = true;
        }
        lane.open = batch;

        return { batch, lane, selfEntry };
      }),
      ({ batch, lane, selfEntry }) =>
        lane.turn
          .withPermit(
            Effect.gen(function* () {
              batch.sealed = true;
              if (lane.open === batch) {
                lane.open = undefined;
              }

              const active = batch.entries.filter((entry) => !entry.cancelled);
              if (active.length === 0) {
                return;
              }

              if (active.length === 1) {
                const only = active[0];
                if (only !== undefined) {
                  const exit = yield* Effect.exit(call(only.args));
                  Deferred.doneUnsafe(only.done, Exit.succeed({ _tag: "Result", exit }));
                }

                return;
              }

              const combined = active.flatMap((entry) => entry.deliveries);
              const batchExit = yield* Effect.exit(call([batch.key, combined]));

              if (Exit.isSuccess(batchExit) && !isReportedDefect(batchExit.value)) {
                for (const entry of active) {
                  Deferred.doneUnsafe(
                    entry.done,
                    Exit.succeed({ _tag: "Result", exit: batchExit }),
                  );
                }

                return;
              }

              if (Exit.hasInterrupts(batchExit)) {
                Deferred.doneUnsafe(
                  selfEntry.done,
                  Exit.succeed({ _tag: "Result", exit: batchExit }),
                );

                return;
              }

              for (const entry of active) {
                if (entry.cancelled) {
                  continue;
                }
                const singleExit = yield* Effect.exit(call(entry.args));
                if (Exit.hasInterrupts(singleExit)) {
                  Deferred.doneUnsafe(
                    selfEntry.done,
                    Exit.succeed({ _tag: "Result", exit: singleExit }),
                  );

                  return;
                }
                Deferred.doneUnsafe(entry.done, Exit.succeed({ _tag: "Result", exit: singleExit }));
              }
            }),
          )
          .pipe(
            Effect.andThen(Deferred.await(selfEntry.done)),
            Effect.flatMap((outcome) => (outcome._tag === "Retry" ? retry() : outcome.exit)),
          ),
      ({ batch, lane }) =>
        Effect.sync(() => {
          batch.sealed = true;
          if (lane.open === batch) {
            lane.open = undefined;
          }
          for (const entry of batch.entries) {
            Deferred.doneUnsafe(entry.done, Exit.succeed({ _tag: "Retry" }));
          }
          releaseLane(fullId, lane);
        }),
    );

  const receive = (
    fullId: string,
    args: readonly unknown[],
    call: (args: readonly unknown[]) => Effect.Effect<unknown, E>,
  ): Effect.Effect<unknown, E> => {
    if (!isReceiveArgs(args)) {
      return call(args);
    }

    const [key, deliveries] = args;
    if (
      deliveries.length === 0 ||
      deliveries.length >= maxDeliveries ||
      deliveries.some(isRevisionDelivery)
    ) {
      return runAlone(fullId, args, call);
    }

    const submit = (): Effect.Effect<unknown, E> =>
      Effect.suspend(() => {
        const open = lanes.get(fullId)?.open;
        if (
          open !== undefined &&
          !open.sealed &&
          open.key === key &&
          open.deliveryCount + deliveries.length <= maxDeliveries
        ) {
          const entry: PendingEntry<E> = {
            args,
            cancelled: false,
            deliveries,
            done: Deferred.makeUnsafe<BatchOutcome<E>>(),
          };
          open.entries.push(entry);
          open.deliveryCount += deliveries.length;

          return Deferred.await(entry.done).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                entry.cancelled = true;
              }),
            ),
            Effect.flatMap((outcome) => (outcome._tag === "Retry" ? submit() : outcome.exit)),
          );
        }

        return runAsLeader(fullId, key, args, deliveries, call, submit);
      });

    return submit();
  };

  return {
    activeLaneCount: () => lanes.size,
    receive,
  };
};
