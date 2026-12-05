import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { VersionConflict } from "../Automation/VersionConflict.rejection.ts";
import { AdRuleId } from "./AdRule.id.ts";
import { AdRuleAlreadyExists, AdRuleNotFound, InvalidAdRuleSpec } from "./AdRule.rejections.ts";
import { AdRuleSpec } from "./AdRuleSpec.ts";

export class AdRuleCreated extends Domain.Event("AdRuleCreated", {
  ruleId: AdRuleId,
  workspaceId: WorkspaceId,
  spec: AdRuleSpec,
  status: Schema.Literals(["draft", "active"]),
  version: Schema.Int,
}) {}

export class CreateAdRule extends Domain.Command(
  "CreateAdRule",
  {
    middleware: [Session, Audited],
    input: {
      ruleId: AdRuleId,
      workspaceId: WorkspaceId,
      spec: AdRuleSpec,
      activate: Schema.optionalKey(Schema.Boolean),
    },
    events: [AdRuleCreated],
    rejects: [MissingPermission, AdRuleAlreadyExists, InvalidAdRuleSpec],
    reply: {
      ruleId: AdRuleId,
      status: Schema.Literals(["draft", "active"]),
      version: Schema.Int,
    },
  },
  {
    description: "Creates a scheduled automated ad rule for a workspace. Needs automations:manage.",
  },
) {}

export class AdRuleUpdated extends Domain.Event("AdRuleUpdated", {
  workspaceId: WorkspaceId,
  spec: AdRuleSpec,
  version: Schema.Int,
}) {}

export class UpdateAdRule extends Domain.Command(
  "UpdateAdRule",
  {
    middleware: [Session, Audited],
    input: {
      ruleId: AdRuleId,
      workspaceId: WorkspaceId,
      spec: AdRuleSpec,
      expectedVersion: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    },
    events: [AdRuleUpdated],
    rejects: [MissingPermission, AdRuleNotFound, VersionConflict, InvalidAdRuleSpec],
    reply: {
      ruleId: AdRuleId,
      version: Schema.Int,
    },
  },
  {
    description:
      "Updates an automated ad rule with optional optimistic concurrency check. Needs automations:manage.",
  },
) {}

export class AdRuleActivated extends Domain.Event("AdRuleActivated", {
  workspaceId: WorkspaceId,
  version: Schema.Int,
}) {}

export class ActivateAdRule extends Domain.Command(
  "ActivateAdRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: AdRuleId, workspaceId: WorkspaceId },
    events: [AdRuleActivated],
    rejects: [MissingPermission, AdRuleNotFound],
    reply: { ruleId: AdRuleId, status: Schema.Literal("active"), version: Schema.Int },
  },
  {
    description: "Activates a draft or paused automated ad rule. Needs automations:manage.",
  },
) {}

export class AdRulePaused extends Domain.Event("AdRulePaused", {
  workspaceId: WorkspaceId,
  version: Schema.Int,
}) {}

export class PauseAdRule extends Domain.Command(
  "PauseAdRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: AdRuleId, workspaceId: WorkspaceId },
    events: [AdRulePaused],
    rejects: [MissingPermission, AdRuleNotFound],
    reply: { ruleId: AdRuleId, status: Schema.Literal("paused"), version: Schema.Int },
  },
  {
    description: "Pauses an active automated ad rule. Needs automations:manage.",
  },
) {}

export class AdRuleDeleted extends Domain.Event("AdRuleDeleted", {
  ruleId: AdRuleId,
  workspaceId: WorkspaceId,
}) {}

export class DeleteAdRule extends Domain.Command(
  "DeleteAdRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: AdRuleId, workspaceId: WorkspaceId },
    events: [AdRuleDeleted],
    rejects: [MissingPermission, AdRuleNotFound],
  },
  {
    description: "Deletes an automated ad rule from the workspace. Needs automations:manage.",
  },
) {}

export class AdRuleErased extends Domain.Event("AdRuleErased", {}) {}

export class EraseAdRule extends Domain.Command(
  "EraseAdRule",
  {
    input: { ruleId: AdRuleId, workspaceId: WorkspaceId },
    events: [AdRuleErased],
  },
  {
    description: "Erases an automated ad rule during workspace erasure.",
  },
) {}
