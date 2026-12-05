import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationSpec } from "../RuleSpec.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { InvalidAutomationSpec } from "./InvalidAutomationSpec.rejection.ts";
import { VersionConflict } from "./VersionConflict.rejection.ts";

/** Recorded when an automation's configuration is updated; increments optimistic concurrency `version`. */
export class AutomationUpdated extends Domain.Event("AutomationUpdated", {
  workspaceId: WorkspaceId,
  spec: AutomationSpec,
  version: Schema.Int,
}) {}

/** Update an automation rule, optionally guarded by `expectedVersion` (`If-Match`). */
export class UpdateAutomation extends Domain.Command(
  "UpdateAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
      spec: AutomationSpec,
      expectedVersion: Schema.optionalKey(Schema.Int),
    },
    events: [AutomationUpdated],
    rejects: [MissingPermission, AutomationNotFound, VersionConflict, InvalidAutomationSpec],
    reply: { automationId: AutomationId, version: Schema.Int },
  },
  {
    description:
      "Updates an automation rule, enforcing optimistic concurrency when `expectedVersion` (`If-Match`) is provided. Needs automations:manage.",
  },
) {}
