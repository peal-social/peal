import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationUnlisted } from "../Workspace/AutomationListed.event.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationEnded } from "./AutomationEnded.event.ts";

/**
 * End an automation by itself: its starter can no longer answer comments
 * (`starterGone`, sent by `Triggering`), or the social account it answers on left
 * (`socialAccountGone`, sent by `Departure`). Never refused; one already ended
 * records nothing.
 */
export class EndAutomation extends Domain.Command(
  "EndAutomation",
  {
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
      reason: Schema.Literals(["starterGone", "socialAccountGone"]),
    },
    events: [AutomationEnded, AutomationUnlisted],
  },
  { description: "Ends an automation whose starter or social account is gone." },
) {}
