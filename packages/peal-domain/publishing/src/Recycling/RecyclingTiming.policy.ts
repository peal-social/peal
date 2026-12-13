import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { RecyclingEnded } from "./EndRecycling.command.ts";
import { MakeOccurrence } from "./MakeOccurrence.command.ts";
import { RecyclingPaused } from "./PauseRecycling.command.ts";
import { OccurrenceMade } from "./RecordOccurrence.command.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import { deadlineOf, type RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingResumed } from "./ResumeRecycling.command.ts";
import { RecyclingStarted } from "./StartRecycling.command.ts";

/**
 * Whenever a rule starts, resumes or made an occurrence, arm its deadline
 * for the next at its latest occurrence's time, so there is one occurrence
 * ahead; when it is paused or ends, disarm it. No cron scans the rules. A
 * deadline that fires anyway names an occurrence the rule no longer waits
 * for, and records nothing.
 */
export class RecyclingTiming extends Domain.Policy(
  "RecyclingTiming",
  {
    from: RecyclingRule,
    on: [RecyclingStarted, RecyclingResumed, OccurrenceMade, RecyclingPaused, RecyclingEnded],
  },
  {
    description:
      "Arms a recycling rule's deadline for its next occurrence, and disarms it when the rule pauses or ends.",
  },
) {}

export const RecyclingTimingLive = RecyclingTiming.toLayer(
  Effect.gen(function* () {
    const rules = yield* RecyclingRule;

    const disarm = (ruleId: RecyclingRuleId) =>
      rules
        .unschedule(ruleId, deadlineOf(ruleId))
        .pipe(
          Effect.catchTag(
            ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
            () => Effect.void,
          ),
        );
    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "RecyclingPaused" || event._tag === "RecyclingEnded")
        return yield* disarm(source.id);
      const rule = yield* rules.get(source);
      if (rule._tag !== "Kept" || rule.status._tag !== "Active" || rule.nextDueAt === null) return;
      yield* rules.schedule(MakeOccurrence.make({ ruleId: source.id, occurrence: rule.made + 1 }), {
        at: rule.lastDueAt,
        commandId: deadlineOf(source.id),
      });
    });
  }),
);
