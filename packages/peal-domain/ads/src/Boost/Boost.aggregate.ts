import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { manageAds, spendAds } from "../Permissions.ts";
import { CallStarted } from "../Placement/CallStarted.event.ts";
import { AccountChecked, CheckAccount } from "../Placement/CheckAccount.command.ts";
import {
  BoostStarted,
  BoostUnconfirmed,
  CallEnded,
  EndCall,
  type Next,
} from "../Placement/EndCall.command.ts";
import { FailBoost } from "../Placement/FailBoost.command.ts";
import { failureOf, isForNow } from "../Placement/Refusal.ts";
import { StartCall } from "../Placement/StartCall.command.ts";
import { BoostId } from "./Boost.id.ts";
import { BoostFailed } from "./BoostFailed.event.ts";
import { BoostNotFound } from "./BoostNotFound.rejection.ts";
import {
  type Asked,
  BoostState,
  type Call,
  callInFlight,
  noObjects,
  type Objects,
  type Outcome,
} from "./BoostState.ts";
import { commitmentOf } from "./Budget.ts";
import { BoostCompleted, CompleteBoost } from "./CompleteBoost.command.ts";
import { BoostPaused, PauseAsked, PauseBoost, PauseNotConfirmed } from "./PauseBoost.command.ts";
import { BoostRequested } from "./RequestBoost.command.ts";
import {
  BoostResumed,
  ResumeAsked,
  ResumeBoost,
  ResumeNotConfirmed,
  ResumeRefused,
} from "./ResumeBoost.command.ts";
import {
  BoostStopped,
  CallInFlight,
  StopAsked,
  StopBoost,
  StopNotConfirmed,
} from "./StopBoost.command.ts";

const asked = (s: BoostState, f: (s: Asked) => Asked): BoostState =>
  s._tag === "Asked" ? f(s) : s;

// An object a call made or found, kept on the boost.
const withObject = (objects: Objects, step: Call["step"], outcome: Outcome): Objects => {
  const objectId = outcome._tag === "Done" || outcome._tag === "Found" ? outcome.objectId : null;
  if (objectId === null) return objects;
  if (step === "createCampaign") return { ...objects, campaignId: objectId };
  if (step === "createAdSet") return { ...objects, adSetId: objectId };
  if (step === "createAd") return { ...objects, adId: objectId };
  return objects;
};

/** How each event changes a boost, shared by the aggregate and the views that show it. */
export const fold = {
  BoostRequested: (_: BoostState, e: BoostRequested): BoostState => ({
    _tag: "Asked",
    order: e.order,
    committed: e.committed,
    status: { _tag: "Requested" },
    objects: noObjects,
    calls: [],
    cap: null,
    stopAsked: null,
    pauseAsked: null,
    resumeAsked: null,
    activatedAt: null,
  }),
  StopAsked: (s: BoostState, _: StopAsked, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({ ...b, stopAsked: at })),
  // A pause or a resume asked before the stop went with it: the member asks again.
  StopNotConfirmed: (s: BoostState): BoostState =>
    asked(s, (b) => ({ ...b, stopAsked: null, pauseAsked: null, resumeAsked: null })),
  BoostStopped: (s: BoostState, e: BoostStopped, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({
      ...b,
      committed: e.committed,
      stopAsked: null,
      pauseAsked: null,
      resumeAsked: null,
      status: { _tag: "Stopped", at },
    })),
  PauseAsked: (s: BoostState, _: PauseAsked, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({ ...b, pauseAsked: at })),
  PauseNotConfirmed: (s: BoostState): BoostState => asked(s, (b) => ({ ...b, pauseAsked: null })),
  BoostPaused: (s: BoostState, _: BoostPaused, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({ ...b, pauseAsked: null, status: { _tag: "Paused", since: at } })),
  ResumeAsked: (s: BoostState, _: ResumeAsked, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({ ...b, resumeAsked: at })),
  ResumeNotConfirmed: (s: BoostState): BoostState => asked(s, (b) => ({ ...b, resumeAsked: null })),
  ResumeRefused: (s: BoostState, _: ResumeRefused): BoostState =>
    asked(s, (b) => ({ ...b, resumeAsked: null })),
  BoostResumed: (s: BoostState, _: BoostResumed, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({ ...b, resumeAsked: null, status: { _tag: "Active", since: at } })),
  AccountChecked: (s: BoostState, e: AccountChecked): BoostState =>
    asked(s, (b) => ({ ...b, cap: e.cap })),
  CallStarted: (s: BoostState, e: CallStarted, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({
      ...b,
      calls: [...b.calls, { seq: e.seq, step: e.step, startedAt: at, outcome: null }],
    })),
  CallEnded: (s: BoostState, e: CallEnded): BoostState =>
    asked(s, (b) => {
      const call = b.calls.find((each) => each.seq === e.seq);
      return {
        ...b,
        calls: b.calls.map((each) => (each.seq === e.seq ? { ...each, outcome: e.outcome } : each)),
        objects: call === undefined ? b.objects : withObject(b.objects, call.step, e.outcome),
      };
    }),
  BoostStarted: (s: BoostState, _: BoostStarted, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({
      ...b,
      status: { _tag: "Active", since: at },
      activatedAt: b.activatedAt ?? at,
    })),
  BoostUnconfirmed: (s: BoostState, _: BoostUnconfirmed, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({
      ...b,
      pauseAsked: null,
      resumeAsked: null,
      status: { _tag: "Unconfirmed", since: at },
      activatedAt: b.activatedAt ?? at,
    })),
  BoostFailed: (s: BoostState, e: BoostFailed, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({
      ...b,
      committed: 0,
      status: { _tag: "Failed", at, reason: e.reason, code: e.code },
    })),
  BoostCompleted: (s: BoostState, _: BoostCompleted, at: DateTime.Utc): BoostState =>
    asked(s, (b) => ({ ...b, status: { _tag: "Completed", at } })),
};

const isRunning = (s: Asked) =>
  s.status._tag === "Active" || s.status._tag === "Paused" || s.status._tag === "Unconfirmed";

/** A boost whose run is over: completed, stopped or failed. */
const isOver = (s: Asked) =>
  s.status._tag === "Completed" || s.status._tag === "Stopped" || s.status._tag === "Failed";

/** A boost still being placed, with no call under way, that no member asked to stop. */
const placeable = (s: BoostState): s is Asked =>
  s._tag === "Asked" &&
  s.status._tag === "Requested" &&
  s.stopAsked === null &&
  callInFlight(s) === undefined;

/** Whether the network may run the boost now: it ran, or was told to. */
const mayRun = (s: Asked): boolean =>
  isRunning(s) ||
  (s.objects.campaignId !== null && s.calls.some((call) => call.step === "activateCampaign"));

/**
 * What a boost stopped at \`now\` can have cost at most. One that never ran
 * cost nothing. A lifetime budget stays whole: the network may have spent
 * all of it. A daily budget counts the days it ran, with the share the
 * network may add on each, never more than it committed.
 */
export const committedWhenStopped = (s: Asked, now: DateTime.Utc): number => {
  if (s.activatedAt === null) return 0;
  if (s.order.budget._tag === "Lifetime") return s.committed;
  const until = DateTime.isLessThan(now, s.order.endsAt) ? now : s.order.endsAt;
  return Math.min(
    s.committed,
    commitmentOf(s.order.budget, s.activatedAt, until, s.order.timeZone),
  );
};

/**
 * Who may pause or resume a boost: a member of its workspace holding one of
 * `permissions`, in their own name (staff acting as a member only read).
 * Another workspace's boost reads as none.
 */
const judged = (s: BoostState, boostId: BoostId, permissions: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (s._tag !== "Asked") return yield* BoostNotFound.make({ boostId });
    const actor = yield* CurrentActor;
    if (actor._tag !== "Member" || actor.workspaceId !== s.order.workspaceId)
      return yield* BoostNotFound.make({ boostId });
    const holds = permissions.some((permission) => actor.permissions.includes(permission));
    if (!holds || (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)) {
      return yield* MissingPermission.make({ permission: permissions[0] ?? spendAds });
    }

    return s;
  });

/** What follows a call's end for the boost, besides the end itself. */
const consequenceOf = (step: Call["step"], outcome: Outcome) => {
  // The member's stop, confirmed or not.
  if (outcome._tag === "Refused") {
    if (step === "pause") return [BoostUnconfirmed.make()];
    return isForNow(outcome.kind)
      ? []
      : [BoostFailed.make({ reason: failureOf(outcome.kind), code: outcome.code })];
  }
  const done = outcome._tag === "Done" || outcome._tag === "Found";
  if (step === "activateCampaign") {
    if (done) return [BoostStarted.make()];
    if (outcome._tag === "Unknown") return [BoostUnconfirmed.make()];
    return [];
  }
  if (step === "pause") {
    return done
      ? [BoostFailed.make({ reason: "networkUnavailable", code: null })]
      : [BoostUnconfirmed.make()];
  }
  return [];
};

/** What the placement does after the boost's latest change. */
export const nextOf = (s: BoostState): Next => {
  if (s._tag !== "Asked" || s.status._tag !== "Requested") return "Stop";
  const last = s.calls[s.calls.length - 1];
  if (last === undefined || last.outcome === null) return "Continue";
  return last.outcome._tag === "Done" || last.outcome._tag === "Found" ? "Continue" : "Retry";
};

/**
 * One published post promoted on one ad account: what was asked, what it
 * commits against the ceiling, the objects made at the network, every
 * request sent there, and where it stands.
 */
export class Boost extends Domain.Aggregate(
  "Boost",
  {
    id: BoostId,
    state: BoostState,
    initial: { _tag: "Absent" },
    commands: [
      StopBoost,
      PauseBoost,
      ResumeBoost,
      CheckAccount,
      StartCall,
      EndCall,
      FailBoost,
      CompleteBoost,
    ],
    events: [BoostRequested, CallStarted, ResumeRefused],
    keyOf: (cmd) => cmd.boostId,
    decide: {
      CheckAccount: (s, cmd) => {
        if (!placeable(s)) return [];
        if (cmd.facts.currency !== s.order.currency)
          return [BoostFailed.make({ reason: "currencyMismatch", code: null })];
        if (cmd.facts.status !== "active")
          return [BoostFailed.make({ reason: "accountUnusable", code: null })];
        const cap = { spendCap: cmd.facts.spendCap, amountSpent: cmd.facts.amountSpent };
        return s.cap !== null &&
          s.cap.spendCap === cap.spendCap &&
          s.cap.amountSpent === cap.amountSpent
          ? []
          : [AccountChecked.make({ cap })];
      },
      StopBoost: Effect.fn(function* (s, cmd, { now }) {
        if (s._tag !== "Asked") return yield* BoostNotFound.make({ boostId: cmd.boostId });
        const actor = yield* CurrentActor;
        const holds = (permission: string) =>
          actor._tag === "Member" &&
          actor.workspaceId === s.order.workspaceId &&
          actor.permissions.includes(permission);
        if (actor._tag !== "Member" || actor.workspaceId !== s.order.workspaceId) {
          return yield* BoostNotFound.make({ boostId: cmd.boostId });
        }
        // Staff acting as a member only read.
        if (
          (!holds(spendAds) && !holds(manageAds)) ||
          (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
        ) {
          return yield* MissingPermission.make({ permission: spendAds });
        }
        if (
          s.stopAsked !== null ||
          s.status._tag === "Stopped" ||
          s.status._tag === "Completed" ||
          s.status._tag === "Failed"
        ) {
          return [];
        }
        if (callInFlight(s) !== undefined || s.pauseAsked !== null || s.resumeAsked !== null) {
          return yield* CallInFlight.make();
        }

        return mayRun(s)
          ? [StopAsked.make()]
          : [BoostStopped.make({ committed: committedWhenStopped(s, now) })];
      }),
      PauseBoost: Effect.fn(function* (s, cmd) {
        const b = yield* judged(s, cmd.boostId, [spendAds, manageAds]);
        if (b.status._tag !== "Active" || b.pauseAsked !== null) return [];
        if (callInFlight(b) !== undefined || b.stopAsked !== null || b.resumeAsked !== null) {
          return yield* CallInFlight.make();
        }

        return [PauseAsked.make()];
      }),
      ResumeBoost: Effect.fn(function* (s, cmd) {
        const b = yield* judged(s, cmd.boostId, [spendAds]);
        if (b.status._tag !== "Paused" || b.resumeAsked !== null) return [];
        if (callInFlight(b) !== undefined || b.stopAsked !== null || b.pauseAsked !== null) {
          return yield* CallInFlight.make();
        }

        return [ResumeAsked.make()];
      }),
      StartCall: (s, cmd) => {
        if (s._tag !== "Asked") return [];
        const idle = callInFlight(s) === undefined;
        const stopping = cmd.step === "pause" && s.stopAsked !== null && !isOver(s) && idle;
        const pausing =
          cmd.step === "pause" &&
          s.pauseAsked !== null &&
          s.stopAsked === null &&
          s.status._tag === "Active" &&
          idle;
        let allowed: boolean;
        if (cmd.purpose === "place") {
          allowed = placeable(s);
        } else if (cmd.purpose === "pause") {
          allowed = pausing;
        } else if (cmd.purpose === "stop") {
          allowed = stopping;
        } else {
          allowed = placeable(s) || stopping || pausing;
        }
        return allowed ? [CallStarted.make({ seq: s.calls.length + 1, step: cmd.step })] : [];
      },
      EndCall: (s, cmd, { now }) => {
        if (s._tag !== "Asked") return [];
        const call = s.calls.find((each) => each.seq === cmd.seq);
        if (call === undefined || call.outcome !== null) return [];
        const ended = CallEnded.make({ seq: cmd.seq, outcome: cmd.outcome });
        // Over (its run ended, stopped or failed) while the call was out: the call's end is all
        // that is recorded, so a late pause or resume never moves a closed boost or its commitment.
        if (isOver(s)) return [ended];
        const confirmed = cmd.outcome._tag === "Done" || cmd.outcome._tag === "Found";
        if (call.step === "pause" && s.stopAsked !== null) {
          if (confirmed)
            return [ended, BoostStopped.make({ committed: committedWhenStopped(s, now) })];
          // Still being placed, its placement ended on the stop: the campaign may run, and nothing
          // places it any more. Unconfirmed, counted, for a person, who may ask to stop again.
          return s.status._tag === "Requested"
            ? [ended, StopNotConfirmed.make(), BoostUnconfirmed.make()]
            : [ended, StopNotConfirmed.make()];
        }
        if (call.step === "pause" && s.pauseAsked !== null) {
          return [ended, confirmed ? BoostPaused.make() : PauseNotConfirmed.make()];
        }
        if (call.step === "resume" && s.resumeAsked !== null) {
          // Turned on, it spends; no answer it can read is the start's lost answer: counted, for a person.
          if (confirmed) return [ended, BoostResumed.make()];
          if (cmd.outcome._tag === "Unknown") return [ended, BoostUnconfirmed.make()];
          return [ended, ResumeNotConfirmed.make()];
        }
        if (s.status._tag !== "Requested") return [ended];
        const consequence = consequenceOf(call.step, cmd.outcome);
        // Its end passed while the call was out, which `CompleteBoost` left to it: a boost that
        // runs from now, or may, completes at once. Its commitment stays counted.
        const runs = consequence.some(
          (event) => event._tag === "BoostStarted" || event._tag === "BoostUnconfirmed",
        );
        return runs && !DateTime.isLessThan(now, s.order.endsAt)
          ? [ended, ...consequence, BoostCompleted.make()]
          : [ended, ...consequence];
      },
      FailBoost: (s, cmd) =>
        placeable(s) ? [BoostFailed.make({ reason: cmd.reason, code: cmd.code })] : [],
      CompleteBoost: (s, _, { now }) => {
        if (s._tag !== "Asked" || DateTime.isLessThan(now, s.order.endsAt)) return [];
        if (isRunning(s)) return [BoostCompleted.make()];
        if (placeable(s)) return [BoostFailed.make({ reason: "runOver", code: null })];
        return [];
      },
    },
    evolve: {
      BoostRequested: fold.BoostRequested,
      AccountChecked: fold.AccountChecked,
      CallStarted: (s, e, { at }) => fold.CallStarted(s, e, at),
      CallEnded: fold.CallEnded,
      BoostStarted: (s, e, { at }) => fold.BoostStarted(s, e, at),
      BoostUnconfirmed: (s, e, { at }) => fold.BoostUnconfirmed(s, e, at),
      BoostFailed: (s, e, { at }) => fold.BoostFailed(s, e, at),
      BoostCompleted: (s, e, { at }) => fold.BoostCompleted(s, e, at),
      StopAsked: (s, e, { at }) => fold.StopAsked(s, e, at),
      StopNotConfirmed: (s) => fold.StopNotConfirmed(s),
      BoostStopped: (s, e, { at }) => fold.BoostStopped(s, e, at),
      PauseAsked: (s, e, { at }) => fold.PauseAsked(s, e, at),
      PauseNotConfirmed: (s) => fold.PauseNotConfirmed(s),
      BoostPaused: (s, e, { at }) => fold.BoostPaused(s, e, at),
      ResumeAsked: (s, e, { at }) => fold.ResumeAsked(s, e, at),
      ResumeNotConfirmed: (s) => fold.ResumeNotConfirmed(s),
      ResumeRefused: (s, e) => fold.ResumeRefused(s, e),
      BoostResumed: (s, e, { at }) => fold.BoostResumed(s, e, at),
    },
    reply: {
      PauseBoost: (s) => ({
        status: s._tag === "Asked" ? s.status._tag : "Requested",
        pausing: s._tag === "Asked" && s.pauseAsked !== null,
      }),
      ResumeBoost: (s) => ({
        status: s._tag === "Asked" ? s.status._tag : "Requested",
        resuming: s._tag === "Asked" && s.resumeAsked !== null,
      }),
      StopBoost: (s) => ({
        status: s._tag === "Asked" ? s.status._tag : "Requested",
        stopping: s._tag === "Asked" && s.stopAsked !== null,
      }),
      CheckAccount: (s) => ({
        next: s._tag === "Asked" && s.status._tag === "Requested" ? "Continue" : "Stop",
      }),
      StartCall: (_, events) => {
        const started = events.find((event) => event._tag === "CallStarted");
        return {
          call:
            started === undefined
              ? { _tag: "Stop" as const }
              : { _tag: "Go" as const, seq: started.seq },
        };
      },
      EndCall: (s) => ({ next: nextOf(s) }),
    },
    transitions: {
      /** What a boost commits never goes up. */
      CommittedOnlyGoesDown: ({ before, after }) =>
        before._tag !== "Asked" || (after._tag === "Asked" && after.committed <= before.committed),
      /** At most one request is under way at a time, so none is sent while another may be landing. */
      OneCallAtATime: ({ after }) =>
        after._tag !== "Asked" || after.calls.filter((call) => call.outcome === null).length <= 1,
      /** An unconfirmed boost is never touched again by Peal: only a person settles it. */
      UnconfirmedStaysForAPerson: ({ before, after }) =>
        before._tag !== "Asked" ||
        before.status._tag !== "Unconfirmed" ||
        (after._tag === "Asked" &&
          (after.status._tag === "Unconfirmed" ||
            after.status._tag === "Completed" ||
            after.status._tag === "Stopped")),
    },
  },
  {
    description:
      "A published post promoted on an ad account: its order, its commitment, its calls to the network.",
  },
) {}
