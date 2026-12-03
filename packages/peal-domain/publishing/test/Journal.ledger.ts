import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import {
  dispatched,
  dispatchStays,
  ended,
  mayCall,
  mayDispatch,
  quietWhileUnconfirmed,
  retried,
  started,
  startsOnce,
  staysOn,
} from "../src/Post/Journal.ts";
import { TargetRetried } from "../src/Post/RetryTarget.command.ts";
import { After, isRetryable, Outcome, Status, Target } from "../src/Post/Target.ts";
import { CallDispatched } from "../src/Send/DispatchCall.command.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { CallStarted, idempotencyKeyOf } from "../src/Send/StartCall.command.ts";

// One target's call journal, as its proof reads it: the target's state, and
// the steps `Post` takes on a target, each through the same functions
// (`src/Post/Journal.ts`). `Start` is `StartCall` on the target it names,
// `Dispatch` is `DispatchCall`,
// `End` is `EndCall`, `Retry` is a member's `RetryTarget`. `Settle` stands
// for every other change of a target's status (settling, confirming,
// dropping, cancelling): it may set any status, which is more than `Post`
// does, so a rule proved with it holds for less too. What `Post` does
// around a target (finding it, the post's own status, the cancel that
// settles instead of starting) is in its stories and in
// `CallJournal.prop.test.ts`.

const key = {
  postTargetId: PostTargetId,
  round: Schema.Int,
  part: Schema.Int,
  attempt: Schema.Int,
};

export class Start extends Domain.Command(
  "Start",
  { input: key, events: [CallStarted] },
  { description: "StartCall on one target." },
) {}

export class Dispatch extends Domain.Command(
  "Dispatch",
  { input: key, events: [CallDispatched] },
  { description: "DispatchCall on one target." },
) {}

export class End extends Domain.Command(
  "End",
  { input: { ...key, outcome: Outcome, after: After }, events: [CallEnded] },
  { description: "EndCall on one target." },
) {}

export class Retry extends Domain.Command(
  "Retry",
  { input: { postTargetId: PostTargetId }, events: [TargetRetried] },
  { description: "A member's RetryTarget on one target." },
) {}

export class Settled extends Domain.Event("Settled", { status: Status }) {}

export class Settle extends Domain.Command(
  "Settle",
  { input: { postTargetId: PostTargetId, status: Status }, events: [Settled] },
  { description: "Any other change of the target's status." },
) {}

export class Journal extends Domain.Aggregate(
  "Journal",
  {
    id: PostTargetId,
    state: Target,
    initial: {
      targetId: PostTargetId.make("target"),
      socialAccountId: "account" as Target["socialAccountId"],
      round: 1,
      liveParts: [],
      calls: [],
      dueAt: null,
      status: { _tag: "Pending" },
    },
    commands: [Start, Dispatch, End, Retry, Settle],
    events: [],
    keyOf: (cmd) => cmd.postTargetId,
    decide: {
      Start: (t, cmd) =>
        mayCall(t, cmd) && !(t.status._tag === "Publishing" && t.status.cancelRequested)
          ? [
              CallStarted.make({
                targetId: t.targetId,
                round: cmd.round,
                part: cmd.part,
                attempt: cmd.attempt,
                idempotencyKey: idempotencyKeyOf(t.targetId, cmd.round, cmd.part, cmd.attempt),
              }),
            ]
          : [],
      Dispatch: (t, cmd) =>
        mayDispatch(t, cmd)
          ? [
              CallDispatched.make({
                targetId: t.targetId,
                round: cmd.round,
                part: cmd.part,
                attempt: cmd.attempt,
              }),
            ]
          : [],
      End: (t, cmd) =>
        t.status._tag === "Publishing" &&
        t.calls.some(
          (call) =>
            call.round === cmd.round &&
            call.part === cmd.part &&
            call.attempt === cmd.attempt &&
            call.outcome === null,
        )
          ? [
              CallEnded.make({
                targetId: t.targetId,
                round: cmd.round,
                part: cmd.part,
                attempt: cmd.attempt,
                outcome: cmd.outcome,
                after: cmd.after,
              }),
            ]
          : [],
      Retry: (t) =>
        isRetryable(t) ? [TargetRetried.make({ targetId: t.targetId, round: t.round + 1 })] : [],
      Settle: (_, cmd) => [Settled.make({ status: cmd.status })],
    },
    evolve: {
      CallStarted: (t, e, { at }) => started(t, e, at),
      CallDispatched: (t, e) => ({ ...t, calls: dispatched(t.calls, e) }),
      CallEnded: (t, e) => ({ ...t, calls: ended(t.calls, e) }),
      TargetRetried: (t, e, { at }) => retried(t, e, at),
      Settled: (t, e) => ({ ...t, status: e.status }),
    },
    invariants: {
      ACallStartsOnce: (t) => startsOnce(t.calls),
    },
    transitions: {
      AStartedCallStays: ({ before, after }) => staysOn(before, after),
      AnUnconfirmedTargetStaysQuiet: ({ before, after }) => quietWhileUnconfirmed(before, after),
      ADispatchedCallStays: ({ before, after }) => dispatchStays(before, after),
    },
  },
  { description: "One target's call journal and its rules, for their proof." },
) {}
