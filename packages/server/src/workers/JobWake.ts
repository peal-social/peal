import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/**
 * In-process wake coordinator attached to an `OperationalStore` so workers wake as soon as a job
 * becomes due instead of waiting out the full periodic poll interval. The periodic poll still runs
 * as the fallback for multi-process setups, retries, and expired leases.
 */
export interface JobWake<Kind extends string = string> {
  /** Records a newly written job and wakes a waiting worker if it is due now or earlier than planned. */
  readonly notify: (kind: Kind, runAtMs: number) => Effect.Effect<void>;
  /** Captures the current wake generation for `kind` before claiming due jobs. */
  readonly snapshot: (kind: Kind) => number;
  /**
   * Waits until `maxWait` elapses, a due job arrives after `sinceSeq`, or the earliest tracked
   * future `runAtMs` becomes due (additional later timestamps fall back to the periodic poll).
   */
  readonly wait: (kind: Kind, maxWait: Duration.Input, sinceSeq: number) => Effect.Effect<void>;
}

interface KindWakeState {
  lastDueSeq: number;
  nextRunAtMs: number | null;
  seq: number;
  signal: Deferred.Deferred<void>;
}

const signalWaiters = (state: KindWakeState): void => {
  const current = state.signal;
  state.signal = Deferred.makeUnsafe<void>();
  Deferred.doneUnsafe(current, Exit.void);
};

/** Creates a store-scoped `JobWake` coordinator with no shared global state. */
export const makeJobWake = <Kind extends string = string>(): JobWake<Kind> => {
  const states = new Map<Kind, KindWakeState>();
  const getState = (kind: Kind): KindWakeState => {
    const existing = states.get(kind);
    if (existing !== undefined) {
      return existing;
    }
    const created: KindWakeState = {
      lastDueSeq: 0,
      nextRunAtMs: null,
      seq: 0,
      signal: Deferred.makeUnsafe<void>(),
    };
    states.set(kind, created);

    return created;
  };

  return {
    notify: (kind, runAtMs) =>
      Effect.map(Clock.currentTimeMillis, (nowMs) => {
        const state = getState(kind);
        state.seq += 1;

        if (runAtMs <= nowMs) {
          state.lastDueSeq = state.seq;
          signalWaiters(state);
        } else if (state.nextRunAtMs !== null && state.nextRunAtMs <= nowMs) {
          state.lastDueSeq = state.seq;
          state.nextRunAtMs = runAtMs;
          signalWaiters(state);
        } else if (state.nextRunAtMs === null || runAtMs < state.nextRunAtMs) {
          state.nextRunAtMs = runAtMs;
          signalWaiters(state);
        }
      }),

    snapshot: (kind) => getState(kind).seq,

    wait: (kind, maxWait, sinceSeq) =>
      Effect.gen(function* () {
        const maxWaitMs = Duration.toMillis(Duration.fromInputUnsafe(maxWait));
        const startedAtMs = yield* Clock.currentTimeMillis;
        const deadlineMs = startedAtMs + maxWaitMs;
        const state = getState(kind);

        while (true) {
          const nowMs = yield* Clock.currentTimeMillis;
          if (state.lastDueSeq > sinceSeq) {
            return;
          }
          if (state.nextRunAtMs !== null && state.nextRunAtMs <= nowMs) {
            state.nextRunAtMs = null;

            return;
          }

          const remainingMs = deadlineMs - nowMs;
          if (remainingMs <= 0) {
            return;
          }

          const waitMs =
            state.nextRunAtMs !== null && state.nextRunAtMs < deadlineMs
              ? Math.max(1, state.nextRunAtMs - nowMs)
              : remainingMs;

          const currentSignal = state.signal;
          yield* Deferred.await(currentSignal).pipe(Effect.timeoutOption(Duration.millis(waitMs)));
        }
      }),
  };
};
