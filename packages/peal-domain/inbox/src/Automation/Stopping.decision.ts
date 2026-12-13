import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberActing } from "../Acting.ts";
import { replyInInbox } from "../Permissions.ts";
import { AutomationUnlisted } from "../Workspace/AutomationListed.event.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { Automation } from "./Automation.aggregate.ts";
import { AutomationEnded } from "./AutomationEnded.event.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { StopAutomation } from "./StopAutomation.command.ts";

/** A member stops an automation: it ends, and its workspace counts it no more, in one commit. */
export class Stopping extends Domain.Decision(StopAutomation, {
  reads: { automation: Automation, workspace: Workspace },
  keyOf: (cmd) => ({ automation: cmd.automationId, workspace: cmd.workspaceId }),
  decide: Effect.fn(function* ({ automation, workspace }, cmd) {
    yield* memberActing(replyInInbox, cmd.workspaceId);
    const s = automation.state;
    if (s._tag === "Absent" || s.workspaceId !== cmd.workspaceId) {
      return yield* AutomationNotFound.make({ automationId: cmd.automationId });
    }

    if (s._tag === "Ended") return [];
    return [
      automation.record(AutomationEnded.make({ reason: "stopped" })),
      workspace.record(AutomationUnlisted.make({ automationId: cmd.automationId })),
    ];
  }),
}) {}
