import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";

/** Recorded when an automation transitions to `active`. */
export class AutomationActivated extends Domain.Event("AutomationActivated", {
  workspaceId: WorkspaceId,
  version: Schema.Int,
}) {}

/** Activate a draft or paused automation rule. */
export class ActivateAutomation extends Domain.Command(
  "ActivateAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
    },
    events: [AutomationActivated],
    rejects: [MissingPermission, AutomationNotFound],
    reply: { automationId: AutomationId, status: Schema.Literal("active"), version: Schema.Int },
  },
  {
    description: "Activates a draft or paused automation rule. Needs automations:manage.",
  },
) {}
