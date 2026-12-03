import * as Domain from "@alchemy.run/domain";
import { AutomationUnlisted } from "../Workspace/AutomationListed.event.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { Automation } from "./Automation.aggregate.ts";
import { AutomationEnded } from "./AutomationEnded.event.ts";
import { EndAutomation } from "./EndAutomation.command.ts";

/** An automation ends by itself: it ends, and its workspace counts it no more, in one commit. */
export class Ending extends Domain.Decision(EndAutomation, {
  reads: { automation: Automation, workspace: Workspace },
  keyOf: (cmd) => ({ automation: cmd.automationId, workspace: cmd.workspaceId }),
  decide: ({ automation, workspace }, cmd) =>
    automation.state._tag === "Live" && automation.state.workspaceId === cmd.workspaceId
      ? [
          automation.record(AutomationEnded.make({ reason: cmd.reason })),
          workspace.record(AutomationUnlisted.make({ automationId: cmd.automationId })),
        ]
      : [],
}) {}
