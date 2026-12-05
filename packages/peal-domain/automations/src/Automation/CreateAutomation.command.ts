import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationSpec } from "../RuleSpec.ts";
import { AutomationId } from "./Automation.id.ts";
import { InvalidAutomationSpec } from "./InvalidAutomationSpec.rejection.ts";

/** An automation rule already exists with this id. */
export class AutomationAlreadyExists extends Domain.Rejection(
  "AutomationAlreadyExists",
  { automationId: AutomationId },
  {
    httpApiStatus: 409,
    description: "An automation with this id already exists.",
  },
) {}

/** Recorded when a new automation is created (starts in `draft` or `active` when `activate: true`). */
export class AutomationCreated extends Domain.Event("AutomationCreated", {
  automationId: AutomationId,
  workspaceId: WorkspaceId,
  spec: AutomationSpec,
  status: Schema.Literals(["draft", "active"]),
  version: Schema.Int,
}) {}

/** Create an event-driven or scheduled automation rule. */
export class CreateAutomation extends Domain.Command(
  "CreateAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
      spec: AutomationSpec,
      activate: Schema.optionalKey(Schema.Boolean),
    },
    events: [AutomationCreated],
    rejects: [MissingPermission, AutomationAlreadyExists, InvalidAutomationSpec],
    reply: {
      automationId: AutomationId,
      version: Schema.Int,
      status: Schema.Literals(["draft", "active"]),
    },
  },
  {
    description:
      "Creates an event or scheduled automation rule in the workspace. Starts as draft unless `activate: true`. Needs automations:manage.",
  },
) {}
