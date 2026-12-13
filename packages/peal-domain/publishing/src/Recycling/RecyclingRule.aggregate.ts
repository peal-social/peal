import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { ChangeRecycling, RecyclingChanged } from "./ChangeRecycling.command.ts";
import { EndRecycling, RecyclingEnded } from "./EndRecycling.command.ts";
import { isWithinEnding, nextDueAfter } from "./Interval.ts";
import { MakeOccurrence, OccurrenceDue } from "./MakeOccurrence.command.ts";
import { PauseRecycling, RecyclingPaused } from "./PauseRecycling.command.ts";
import { OccurrenceMade, RecordOccurrence } from "./RecordOccurrence.command.ts";
import { RecyclingEndsTooSoon } from "./RecyclingEndsTooSoon.rejection.ts";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingRuleEnded } from "./RecyclingRuleEnded.rejection.ts";
import { RecyclingRuleNotFound } from "./RecyclingRuleNotFound.rejection.ts";
import { RecyclingResumed } from "./ResumeRecycling.command.ts";
import { replyOf } from "./RuleReply.ts";
import { type Kept, ruleFold, RuleState } from "./RuleState.ts";
import { RecyclingStarted } from "./StartRecycling.command.ts";
import { StopRecycling } from "./StopRecycling.command.ts";
import { mayChange } from "./Who.ts";

/**
 * When the next occurrence goes out: the time planned, or, when that passed
 * while nothing ran, the next due time after now; never a burst of missed
 * occurrences.
 */
export const plannedAt = (rule: Kept, now: DateTime.Utc): DateTime.Utc =>
  rule.nextDueAt !== null && DateTime.isGreaterThan(rule.nextDueAt, now)
    ? rule.nextDueAt
    : nextDueAfter(rule.interval, rule.anchorAt, rule.timeZone, now);

const ended = (rule: Kept, ruleId: RecyclingRuleId) =>
  rule.status._tag === "Ended"
    ? RecyclingRuleEnded.make({ ruleId, reason: rule.status.reason })
    : undefined;

/**
 * A recycling rule: it makes a source post repeat, a new post one interval
 * after the one before, counted from the source's time in its zone, until
 * its ending. There is at most one occurrence ahead: its deadline, at the
 * latest occurrence's time, marks the next due (`MakeOccurrence`), the
 * `Recycler` sends its post as the starter is now, and the post it made is
 * recorded (`RecordOccurrence`), or the rule ends (`EndRecycling`). Each
 * of those names the occurrence, so a late or repeated one records
 * nothing, and a send that is refused leaves the counts as they were.
 */
export class RecyclingRule extends Domain.Aggregate(
  "RecyclingRule",
  {
    id: RecyclingRuleId,
    state: RuleState,
    initial: { _tag: "Absent" },
    events: [RecyclingStarted, RecyclingResumed],
    commands: [
      ChangeRecycling,
      PauseRecycling,
      StopRecycling,
      MakeOccurrence,
      RecordOccurrence,
      EndRecycling,
    ],
    keyOf: (command) => command.ruleId,
    decide: {
      ChangeRecycling: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept") return yield* RecyclingRuleNotFound.make({ ruleId: cmd.ruleId });
        yield* mayChange(s.workspaceId, s.starter);
        const over = ended(s, cmd.ruleId);
        if (over !== undefined) return yield* over;
        if (
          s.nextDueAt !== null &&
          !isWithinEnding(cmd.ending, s.timeZone, s.made + 1, s.nextDueAt)
        ) {
          return yield* RecyclingEndsTooSoon.make({ firstDueAt: s.nextDueAt });
        }

        return [RecyclingChanged.make({ ending: cmd.ending, variants: cmd.variants })];
      }),
      PauseRecycling: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept") return yield* RecyclingRuleNotFound.make({ ruleId: cmd.ruleId });
        yield* mayChange(s.workspaceId, s.starter);
        const over = ended(s, cmd.ruleId);
        if (over !== undefined) return yield* over;

        return s.status._tag === "Paused" ? [] : [RecyclingPaused.make()];
      }),
      StopRecycling: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept") return yield* RecyclingRuleNotFound.make({ ruleId: cmd.ruleId });
        yield* mayChange(s.workspaceId, s.starter);

        return s.status._tag === "Ended" ? [] : [RecyclingEnded.make({ reason: "stopped" })];
      }),
      MakeOccurrence: (s, cmd, { now }) => {
        if (s._tag !== "Kept" || s.status._tag !== "Active" || cmd.occurrence !== s.made + 1)
          return [];
        const dueAt = plannedAt(s, now);
        // Missed until past its ending: nothing more to make.
        return isWithinEnding(s.ending, s.timeZone, cmd.occurrence, dueAt)
          ? [OccurrenceDue.make({ occurrence: cmd.occurrence, dueAt })]
          : [RecyclingEnded.make({ reason: "completed" })];
      },
      RecordOccurrence: (s, cmd) => {
        if (s._tag !== "Kept" || s.status._tag !== "Active" || s.due?.occurrence !== cmd.occurrence)
          return [];
        const next = nextDueAfter(s.interval, s.anchorAt, s.timeZone, s.due.dueAt);
        const goesOn = isWithinEnding(s.ending, s.timeZone, cmd.occurrence + 1, next);
        return [
          OccurrenceMade.make({
            occurrence: cmd.occurrence,
            postId: cmd.postId,
            dueAt: s.due.dueAt,
            at: cmd.at,
            nextDueAt: goesOn ? next : null,
          }),
          ...(goesOn ? [] : [RecyclingEnded.make({ reason: "completed" })]),
        ];
      },
      EndRecycling: (s, cmd) =>
        s._tag === "Kept" && s.status._tag === "Active" && cmd.occurrence === s.made + 1
          ? [RecyclingEnded.make({ reason: cmd.reason })]
          : [],
    },
    evolve: {
      RecyclingStarted: (s, e) => ruleFold.RecyclingStarted(s, e),
      RecyclingChanged: (s, e) => ruleFold.RecyclingChanged(s, e),
      RecyclingPaused: (s, e, { at }) => ruleFold.RecyclingPaused(s, e, at),
      RecyclingResumed: (s, e) => ruleFold.RecyclingResumed(s, e),
      OccurrenceDue: (s, e) => ruleFold.OccurrenceDue(s, e),
      OccurrenceMade: (s, e) => ruleFold.OccurrenceMade(s, e),
      RecyclingEnded: (s, e, { at }) => ruleFold.RecyclingEnded(s, e, at),
    },
    reply: {
      ChangeRecycling: replyOf,
      PauseRecycling: replyOf,
      StopRecycling: replyOf,
    },
  },
  {
    description:
      "A recycling rule: a source post repeated every interval from its time in its zone, until its ending, one occurrence ahead, each acting as its starter is now.",
  },
) {}
