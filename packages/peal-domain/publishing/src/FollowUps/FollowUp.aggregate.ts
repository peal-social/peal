import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import { ArmFollowUp, FollowUpArmed } from "./ArmFollowUp.command.ts";
import { CancelFollowUp, FollowUpCancelled } from "./CancelFollowUp.command.ts";
import { CheckFollowUp, FollowUpDue, FollowUpExpired } from "./CheckFollowUp.command.ts";
import { EndFollowUpCall, FollowUpCallEnded } from "./EndFollowUpCall.command.ts";
import { FollowUpId } from "./FollowUp.id.ts";
import { type AfterCall, FollowUpState, followUpFold } from "./FollowUpState.ts";
import { FollowUpPutOff, PutOffFollowUp } from "./PutOffFollowUp.command.ts";
import { FollowUpCallStarted, FollowUpDayTurned } from "./StartFollowUpCall.command.ts";
import { dayOf, nextDay, putOffAfter } from "./Terms.ts";

/**
 * One follow-up: a comment under, or a repost of, one target that went
 * live, armed by a rule, due by its deadline, sent once. Its call is
 * recorded before it leaves (`FollowUpCallStarted`) and when it ends, so a
 * run that comes back finds it and never sends it again.
 */
export class FollowUp extends Domain.Aggregate(
  "FollowUp",
  {
    id: FollowUpId,
    state: FollowUpState,
    initial: { _tag: "Absent" },
    events: [FollowUpCallStarted, FollowUpDayTurned],
    commands: [ArmFollowUp, CheckFollowUp, PutOffFollowUp, CancelFollowUp, EndFollowUpCall],
    keyOf: (command) => command.followUpId,
    decide: {
      ArmFollowUp: (s, cmd) => {
        const fresh = s._tag === "Absent";
        // One given up as its rule ended leaves its kind to the next rule.
        const freed =
          s._tag === "Kept" &&
          s.status._tag === "Cancelled" &&
          s.status.reason === "ruleEnded" &&
          s.ruleId !== cmd.ruleId;
        // So does one still waiting for a rule that ended (the sender read it ended, which it stays): its call not begun.
        const left =
          s._tag === "Kept" &&
          (s.status._tag === "Armed" || s.status._tag === "Due") &&
          cmd.replaces !== undefined &&
          s.ruleId === cmd.replaces &&
          s.ruleId !== cmd.ruleId;
        if (!fresh && !freed && !left) return [];
        const { followUpId: _, _tag: __, replaces: ___, ...facts } = cmd;
        return [FollowUpArmed.make(facts)];
      },
      CheckFollowUp: (s, cmd, { now }) => {
        if (s._tag !== "Kept" || s.status._tag !== "Armed" || s.status.attempt !== cmd.attempt)
          return [];
        if (DateTime.isLessThan(now, s.status.dueAt)) return [];
        if (DateTime.isGreaterThan(now, s.until))
          return [FollowUpExpired.make({ reason: s.status.hold ?? "belowThreshold" })];
        return [FollowUpDue.make({ attempt: cmd.attempt + 1, day: dayOf(now) })];
      },
      PutOffFollowUp: (s, cmd, { now }) => {
        if (s._tag !== "Kept" || s.status._tag !== "Due" || s.status.attempt !== cmd.attempt)
          return [];
        const dueAt =
          cmd.hold === "dailyLimit"
            ? nextDay(now)
            : DateTime.addDuration(now, putOffAfter(cmd.attempt));
        return DateTime.isGreaterThan(dueAt, s.until)
          ? [FollowUpExpired.make({ reason: cmd.hold })]
          : [FollowUpPutOff.make({ attempt: cmd.attempt, dueAt, hold: cmd.hold })];
      },
      CancelFollowUp: (s, cmd) =>
        s._tag === "Kept" && s.status._tag === "Due" && s.status.attempt === cmd.attempt
          ? [FollowUpCancelled.make({ reason: cmd.reason })]
          : [],
      EndFollowUpCall: (s, cmd, { now }) => {
        if (s._tag !== "Kept" || s.status._tag !== "Calling" || s.status.attempt !== cmd.attempt)
          return [];
        const outcome = cmd.outcome;
        const after = ((): AfterCall => {
          switch (outcome._tag) {
            case "Live":
              return {
                _tag: "Sent",
                platformPostId: outcome.platformPostId,
                permalink: outcome.permalink,
              };
            case "Unknown":
              return { _tag: "Unconfirmed", reason: outcome.reason };
            case "Refused": {
              // A refusal that passes (the platform down, a rate limit) puts it off; any other fails it.
              if (outcome.refusal !== "PlatformUnavailable" && outcome.refusal !== "RateLimited") {
                return { _tag: "Failed", refusal: outcome.refusal, code: outcome.code };
              }
              const wait = Duration.max(
                putOffAfter(cmd.attempt),
                Duration.millis(outcome.retryAfterMillis ?? 0),
              );
              const dueAt = DateTime.addDuration(now, wait);
              return DateTime.isGreaterThan(dueAt, s.until)
                ? { _tag: "Expired" }
                : { _tag: "PutOff", dueAt };
            }
          }
        })();
        return [FollowUpCallEnded.make({ attempt: cmd.attempt, outcome, after })];
      },
    },
    evolve: {
      FollowUpArmed: (s, e) => followUpFold.FollowUpArmed(s, e),
      FollowUpDue: (s, e) => followUpFold.FollowUpDue(s, e),
      FollowUpPutOff: (s, e) => followUpFold.FollowUpPutOff(s, e),
      FollowUpExpired: (s, e, { at }) => followUpFold.FollowUpExpired(s, e, at),
      FollowUpCancelled: (s, e, { at }) => followUpFold.FollowUpCancelled(s, e, at),
      FollowUpCallStarted: (s, e, { at }) => followUpFold.FollowUpCallStarted(s, e, at),
      FollowUpDayTurned: (s, e) => followUpFold.FollowUpDayTurned(s, e),
      FollowUpCallEnded: (s, e, { at }) => followUpFold.FollowUpCallEnded(s, e, at),
    },
  },
  { description: "One follow-up of one target that went live: armed, due, sent once, or why not." },
) {}
