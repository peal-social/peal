import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationUnlisted } from "../Workspace/AutomationListed.event.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationEnded } from "./AutomationEnded.event.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";

/**
 * Stop an automation for good: it answers nothing more, and no longer
 * counts toward the workspace's limit. One already ended records nothing.
 */
export class StopAutomation extends Domain.Command(
  "StopAutomation",
  {
    middleware: [Session, Audited],
    input: { automationId: AutomationId, workspaceId: WorkspaceId },
    events: [AutomationEnded, AutomationUnlisted],
    rejects: [MissingPermission, AutomationNotFound],
  },
  { description: "Stops an automation for good. Needs inbox:reply." },
) {}
