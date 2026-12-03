import * as DateTime from "effect/DateTime";
import type { CallEnded } from "../Send/EndCall.command.ts";
import type { CallStarted } from "../Send/StartCall.command.ts";
import type { TargetRetried } from "./RetryTarget.command.ts";
import type { Call, Target } from "./Target.ts";

// A target's call journal, one target at a time: what `Post` decides and
// folds for each call, apart so that a proof reads it on one target
// (`test/Journal.prove.test.ts`). `Post` applies these to the target a
// command names; the post around them is in its stories and in
// `test/CallJournal.prop.test.ts`.

/** The call a command names: one attempt at one part in one round. */
export interface CallKey {
  readonly round: number;
  readonly part: number;
  readonly attempt: number;
}

const sameCall = (call: Call, key: CallKey): boolean =>
  call.round === key.round && call.part === key.part && call.attempt === key.attempt;

/**
 * Whether a call may start on the target: it sends in this round, the call
 * was never started, and no other is under way. A target that is not
 * sending (unconfirmed, failed, published, cancelled) starts nothing.
 */
export const mayCall = (target: Target, key: CallKey): boolean =>
  target.round === key.round &&
  target.status._tag === "Publishing" &&
  !target.calls.some((call) => sameCall(call, key) || call.outcome === null);

/** The target with a call started at `at`, not ended. */
export const started = (target: Target, e: CallStarted, at: DateTime.Utc): Target => ({
  ...target,
  calls: [
    ...target.calls,
    {
      round: e.round,
      part: e.part,
      attempt: e.attempt,
      startedAt: at,
      dispatched: false,
      outcome: null,
      after: null,
    },
  ],
});

/**
 * Whether a started call's request may leave: started in this round, not
 * ended, never dispatched, on a target still sending and not asked to
 * cancel.
 */
export const mayDispatch = (target: Target, key: CallKey): boolean =>
  target.round === key.round &&
  target.status._tag === "Publishing" &&
  !target.status.cancelRequested &&
  target.calls.some((call) => sameCall(call, key) && call.outcome === null && !call.dispatched);

/** The target's calls with the one whose request left marked dispatched. */
export const dispatched = (calls: ReadonlyArray<Call>, key: CallKey): ReadonlyArray<Call> =>
  calls.map((call) => (sameCall(call, key) ? { ...call, dispatched: true } : call));

/** Whether a call dispatched stays dispatched while the target stays in the same round. */
export const dispatchStays = (before: Target, after: Target): boolean =>
  after.round !== before.round ||
  before.calls.every(
    (call) =>
      !call.dispatched || after.calls.some((kept) => sameCall(kept, call) && kept.dispatched),
  );

/** The target's calls with the one that ended given its outcome and what follows. */
export const ended = (calls: ReadonlyArray<Call>, e: CallEnded): ReadonlyArray<Call> =>
  calls.map((call) => (sameCall(call, e) ? { ...call, outcome: e.outcome, after: e.after } : call));

/** The target sent again by a member, in a new round with no calls. */
export const retried = (target: Target, e: TargetRetried, at: DateTime.Utc): Target => ({
  ...target,
  round: e.round,
  calls: [],
  dueAt: at,
  status: { _tag: "Publishing" as const, startedAt: at, cancelRequested: false },
});

/** Whether no two calls share a round, a part and an attempt. */
export const startsOnce = (calls: ReadonlyArray<Call>): boolean =>
  calls.every((call, i) =>
    calls.every(
      (other, j) =>
        i === j ||
        call.round !== other.round ||
        call.part !== other.part ||
        call.attempt !== other.attempt,
    ),
  );

/** Whether every call the target started is still there after, with its time, while it stays in the same round. */
export const staysOn = (before: Target, after: Target): boolean =>
  after.round !== before.round ||
  before.calls.every((call) =>
    after.calls.some(
      (kept) => sameCall(kept, call) && DateTime.Equivalence(kept.startedAt, call.startedAt),
    ),
  );

/** Whether a target that was unconfirmed starts no call: only a member's retry sends it again. */
export const quietWhileUnconfirmed = (before: Target, after: Target): boolean =>
  before.status._tag !== "Unconfirmed" ||
  after.round !== before.round ||
  after.calls.length <= before.calls.length;
