import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { readInbox } from "../Permissions.ts";
import { Automation } from "./Automation.aggregate.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { MatchIndex, maxMissesPerAutomation, MissRow } from "./MatchIndex.ts";

/** Recent non-matching comments observed while an automation was active, newest first, for keyword debugging. */
export class Misses extends Domain.Query(
  "Misses",
  {
    input: {
      automationId: AutomationId,
      limit: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxMissesPerAutomation })),
      ),
    },
    success: Schema.Array(MissRow),
    middleware: [Session],
    rejects: [MissingPermission, AutomationNotFound],
  },
  {
    description:
      "Lists recent non-matching comment samples for an automation so members can debug keywords. Needs inbox:read.",
  },
) {}

export const MissesLive = Misses.toLayer(
  Effect.gen(function* () {
    const index = yield* MatchIndex;
    const automations = yield* Automation;

    return Effect.fn(function* ({ automationId, limit }) {
      const actor = yield* memberActing(readInbox);
      const s = yield* automations.get(automationId);
      if (s._tag === "Absent" || actor._tag !== "Member" || s.workspaceId !== actor.workspaceId) {
        return yield* AutomationNotFound.make({ automationId });
      }
      return yield* index.misses(automationId, limit ?? 20);
    });
  }),
);
