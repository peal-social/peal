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
import { MatchDelivery } from "./MatchDelivery.projection.ts";
import { ExecutionStatus, MatchIndex, MatchRow, maxMatches } from "./MatchIndex.ts";
import { Matching } from "./Matching.projection.ts";

/** An automation's latest matches, newest first: each comment it answered (with delivery status) or left, and why. */
export class Matches extends Domain.Query(
  "Matches",
  {
    input: {
      automationId: AutomationId,
      status: Schema.optionalKey(ExecutionStatus),
      limit: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxMatches })),
      ),
    },
    success: Schema.Array(MatchRow),
    waitsFor: [Matching, MatchDelivery],
    middleware: [Session],
    rejects: [MissingPermission, AutomationNotFound],
  },
  {
    description:
      "Lists an automation's latest matches, newest first, optionally filtered by execution status (pending, sent, failed, skipped, gated). Needs inbox:read.",
  },
) {}

export const MatchesLive = Matches.toLayer(
  Effect.gen(function* () {
    const index = yield* MatchIndex;
    const automations = yield* Automation;

    return Effect.fn(function* ({ automationId, status, limit }) {
      const actor = yield* memberActing(readInbox);
      const s = yield* automations.get(automationId);
      if (s._tag === "Absent" || actor._tag !== "Member" || s.workspaceId !== actor.workspaceId) {
        return yield* AutomationNotFound.make({ automationId });
      }
      return yield* index.latest(automationId, limit ?? 50, status);
    });
  }),
);
