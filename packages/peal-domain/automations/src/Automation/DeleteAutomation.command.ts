import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";

/** Recorded when a member deletes an automation rule. */
export class AutomationDeleted extends Domain.Event("AutomationDeleted", {
  automationId: AutomationId,
  workspaceId: WorkspaceId,
}) {}

/** Delete an automation rule permanently. */
export class DeleteAutomation extends Domain.Command(
  "DeleteAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
    },
    events: [AutomationDeleted],
    rejects: [MissingPermission, AutomationNotFound],
    reply: { automationId: AutomationId },
  },
  {
    description: "Deletes an automation rule from the workspace. Needs automations:manage.",
  },
) {}
