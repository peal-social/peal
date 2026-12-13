import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { VersionConflict } from "../Automation/VersionConflict.rejection.ts";
import { manageAutomations } from "../Permissions.ts";
import {
  ActivateAdRule,
  AdRuleActivated,
  AdRuleCreated,
  AdRuleDeleted,
  AdRuleErased,
  AdRulePaused,
  AdRuleUpdated,
  CreateAdRule,
  DeleteAdRule,
  EraseAdRule,
  PauseAdRule,
  UpdateAdRule,
} from "./AdRule.commands.ts";
import { AdRuleId } from "./AdRule.id.ts";
import { AdRuleAlreadyExists, AdRuleNotFound, InvalidAdRuleSpec } from "./AdRule.rejections.ts";
import { AdRuleSpec, validateAdRuleSpec } from "./AdRuleSpec.ts";

/** Aggregate state of one scheduled automated ad rule. */
export const AdRuleState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Present", {
    ruleId: AdRuleId,
    workspaceId: WorkspaceId,
    spec: AdRuleSpec,
    status: Schema.Literals(["draft", "active", "paused"]),
    version: Schema.Int,
    createdAt: Schema.DateTimeUtc,
    updatedAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Deleted", {
    ruleId: AdRuleId,
    workspaceId: WorkspaceId,
    deletedAt: Schema.DateTimeUtc,
  }),
]);
export type AdRuleState = typeof AdRuleState.Type;

export const foldAdRule = {
  AdRuleCreated: (_s: AdRuleState, e: AdRuleCreated, at: DateTime.Utc): AdRuleState => ({
    _tag: "Present",
    ruleId: e.ruleId,
    workspaceId: e.workspaceId,
    spec: e.spec,
    status: e.status,
    version: e.version,
    createdAt: at,
    updatedAt: at,
  }),
  AdRuleUpdated: (s: AdRuleState, e: AdRuleUpdated, at: DateTime.Utc): AdRuleState =>
    s._tag === "Present" ? { ...s, spec: e.spec, version: e.version, updatedAt: at } : s,
  AdRuleActivated: (s: AdRuleState, e: AdRuleActivated, at: DateTime.Utc): AdRuleState =>
    s._tag === "Present" ? { ...s, status: "active", version: e.version, updatedAt: at } : s,
  AdRulePaused: (s: AdRuleState, e: AdRulePaused, at: DateTime.Utc): AdRuleState =>
    s._tag === "Present" ? { ...s, status: "paused", version: e.version, updatedAt: at } : s,
  AdRuleDeleted: (s: AdRuleState, e: AdRuleDeleted, at: DateTime.Utc): AdRuleState => ({
    _tag: "Deleted",
    ruleId: s._tag === "Absent" ? e.ruleId : s.ruleId,
    workspaceId: e.workspaceId,
    deletedAt: at,
  }),
  AdRuleErased: (): AdRuleState => ({ _tag: "Absent" }),
};

/** Automated ad rule aggregate governing lifecycle and validated configuration. */
export class AdRule extends Domain.Aggregate(
  "AdRule",
  {
    id: AdRuleId,
    state: AdRuleState,
    initial: { _tag: "Absent" },
    commands: [CreateAdRule, UpdateAdRule, ActivateAdRule, PauseAdRule, DeleteAdRule, EraseAdRule],
    keyOf: (cmd) => cmd.ruleId,
    decide: {
      CreateAdRule: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Absent") {
          return yield* AdRuleAlreadyExists.make({ ruleId: cmd.ruleId });
        }
        const violations = validateAdRuleSpec(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidAdRuleSpec.make({ violations: [...violations] });
        }

        return [
          AdRuleCreated.make({
            ruleId: cmd.ruleId,
            workspaceId: cmd.workspaceId,
            spec: cmd.spec,
            status: cmd.activate === true ? "active" : "draft",
            version: 1,
          }),
        ];
      }),
      UpdateAdRule: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AdRuleNotFound.make({ ruleId: cmd.ruleId });
        }
        if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== s.version) {
          return yield* VersionConflict.make({
            expected: cmd.expectedVersion,
            actual: s.version,
          });
        }
        const violations = validateAdRuleSpec(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidAdRuleSpec.make({ violations: [...violations] });
        }

        return [
          AdRuleUpdated.make({
            workspaceId: cmd.workspaceId,
            spec: cmd.spec,
            version: s.version + 1,
          }),
        ];
      }),
      ActivateAdRule: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AdRuleNotFound.make({ ruleId: cmd.ruleId });
        }

        if (s.status === "active") return [];
        return [AdRuleActivated.make({ workspaceId: cmd.workspaceId, version: s.version + 1 })];
      }),
      PauseAdRule: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AdRuleNotFound.make({ ruleId: cmd.ruleId });
        }

        if (s.status === "paused") return [];
        return [AdRulePaused.make({ workspaceId: cmd.workspaceId, version: s.version + 1 })];
      }),
      DeleteAdRule: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AdRuleNotFound.make({ ruleId: cmd.ruleId });
        }

        return [AdRuleDeleted.make({ ruleId: cmd.ruleId, workspaceId: cmd.workspaceId })];
      }),
      EraseAdRule: (s) => (s._tag === "Absent" ? [] : [AdRuleErased.make()]),
    },
    evolve: {
      AdRuleCreated: (s, e, { at }) => foldAdRule.AdRuleCreated(s, e, at),
      AdRuleUpdated: (s, e, { at }) => foldAdRule.AdRuleUpdated(s, e, at),
      AdRuleActivated: (s, e, { at }) => foldAdRule.AdRuleActivated(s, e, at),
      AdRulePaused: (s, e, { at }) => foldAdRule.AdRulePaused(s, e, at),
      AdRuleDeleted: (s, e, { at }) => foldAdRule.AdRuleDeleted(s, e, at),
      AdRuleErased: () => foldAdRule.AdRuleErased(),
    },
    reply: {
      CreateAdRule: (s) => ({
        ruleId: s._tag === "Present" ? s.ruleId : AdRuleId.make("missing"),
        status: s._tag === "Present" && s.status === "active" ? "active" : "draft",
        version: s._tag === "Present" ? s.version : 1,
      }),
      UpdateAdRule: (s) => ({
        ruleId: s._tag === "Present" ? s.ruleId : AdRuleId.make("missing"),
        version: s._tag === "Present" ? s.version : 1,
      }),
      ActivateAdRule: (s) => ({
        ruleId: s._tag === "Present" ? s.ruleId : AdRuleId.make("missing"),
        status: "active" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
      PauseAdRule: (s) => ({
        ruleId: s._tag === "Present" ? s.ruleId : AdRuleId.make("missing"),
        status: "paused" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
    },
  },
  {
    description:
      "Scheduled automated ad rule aggregate evaluating campaign, ad-set, and ad metrics over lookback windows.",
  },
) {}
