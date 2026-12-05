import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "./Automation.id.ts";

/** Recorded during workspace erasure to retire an automation aggregate. */
export class AutomationErased extends Domain.Event("AutomationErased", {
  workspaceId: WorkspaceId,
}) {}

/** Internal command erasing an automation during workspace erasure. */
export class EraseAutomation extends Domain.Command(
  "EraseAutomation",
  {
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
    },
    events: [AutomationErased],
  },
  {
    description: "Erases an automation rule as part of workspace erasure.",
  },
) {}
