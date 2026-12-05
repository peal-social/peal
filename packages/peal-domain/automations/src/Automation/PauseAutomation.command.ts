import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";

/** Recorded when an automation transitions to `paused`. */
export class AutomationPaused extends Domain.Event("AutomationPaused", {
  workspaceId: WorkspaceId,
  version: Schema.Int,
}) {}

/** Pause an active or draft automation rule. */
export class PauseAutomation extends Domain.Command(
  "PauseAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
    },
    events: [AutomationPaused],
    rejects: [MissingPermission, AutomationNotFound],
    reply: { automationId: AutomationId, status: Schema.Literal("paused"), version: Schema.Int },
  },
  {
    description: "Pauses an active automation rule. Needs automations:manage.",
  },
) {}
