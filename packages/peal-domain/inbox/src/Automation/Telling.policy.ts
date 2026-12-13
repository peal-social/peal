import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Automation } from "./Automation.aggregate.ts";
import { AutomationEnded } from "./AutomationEnded.event.ts";

/** Whenever a rule that answers comments stops by itself, tell the members who may act, keyed by the event. */
export class RuleTelling extends Domain.Policy(
  "RuleTelling",
  { from: Automation, on: [AutomationEnded] },
  {
    description: "Tells the members who may act that a rule answering comments stopped by itself.",
  },
) {}

export const RuleTellingLive = RuleTelling.toLayer(
  Effect.gen(function* () {
    const automations = yield* Automation;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event.reason === "stopped") return;
      const automation = yield* automations.get(source);
      if (automation._tag === "Absent") return;
      yield* announcements.announce({
        _tag: "CommentRuleStopped",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: automation.workspaceId,
        occurredAt: envelope.at,
        ruleId: source.id,
        reason: event.reason,
      });
    });
  }),
);
