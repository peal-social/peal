import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { validateSpec } from "../Evaluator.ts";
import { manageAutomations } from "../Permissions.ts";
import { AutomationSpec } from "../RuleSpec.ts";
import { ActivateAutomation, AutomationActivated } from "./ActivateAutomation.command.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import {
  AutomationAlreadyExists,
  AutomationCreated,
  CreateAutomation,
} from "./CreateAutomation.command.ts";
import { AutomationDeleted, DeleteAutomation } from "./DeleteAutomation.command.ts";
import { AutomationErased, EraseAutomation } from "./EraseAutomation.command.ts";
import { InvalidAutomationSpec } from "./InvalidAutomationSpec.rejection.ts";
import { AutomationPaused, PauseAutomation } from "./PauseAutomation.command.ts";
import { AutomationUpdated, UpdateAutomation } from "./UpdateAutomation.command.ts";
import { VersionConflict } from "./VersionConflict.rejection.ts";

/** State of one automation rule aggregate. */
export const AutomationState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Present", {
    automationId: AutomationId,
    workspaceId: WorkspaceId,
    spec: AutomationSpec,
    status: Schema.Literals(["draft", "active", "paused"]),
    version: Schema.Int,
    createdAt: Schema.DateTimeUtc,
    updatedAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Deleted", {
    automationId: AutomationId,
    workspaceId: WorkspaceId,
    deletedAt: Schema.DateTimeUtc,
  }),
]);
export type AutomationState = typeof AutomationState.Type;

/** Pure state fold shared by the aggregate and its live view. */
export const foldAutomation = {
  AutomationCreated: (
    _s: AutomationState,
    e: AutomationCreated,
    at: DateTime.Utc,
  ): AutomationState => ({
    _tag: "Present",
    automationId: e.automationId,
    workspaceId: e.workspaceId,
    spec: e.spec,
    status: e.status,
    version: e.version,
    createdAt: at,
    updatedAt: at,
  }),
  AutomationUpdated: (
    s: AutomationState,
    e: AutomationUpdated,
    at: DateTime.Utc,
  ): AutomationState =>
    s._tag === "Present" ? { ...s, spec: e.spec, version: e.version, updatedAt: at } : s,
  AutomationActivated: (
    s: AutomationState,
    e: AutomationActivated,
    at: DateTime.Utc,
  ): AutomationState =>
    s._tag === "Present" ? { ...s, status: "active", version: e.version, updatedAt: at } : s,
  AutomationPaused: (s: AutomationState, e: AutomationPaused, at: DateTime.Utc): AutomationState =>
    s._tag === "Present" ? { ...s, status: "paused", version: e.version, updatedAt: at } : s,
  AutomationDeleted: (
    s: AutomationState,
    e: AutomationDeleted,
    at: DateTime.Utc,
  ): AutomationState => ({
    _tag: "Deleted",
    automationId: s._tag === "Absent" ? e.automationId : s.automationId,
    workspaceId: e.workspaceId,
    deletedAt: at,
  }),
  AutomationErased: (): AutomationState => ({ _tag: "Absent" }),
};

/**
 * One event-driven or scheduled automation rule with monotonic optimistic
 * concurrency versioning (`version`).
 */
export class Automation extends Domain.Aggregate(
  "Automation",
  {
    id: AutomationId,
    state: AutomationState,
    initial: { _tag: "Absent" },
    commands: [
      CreateAutomation,
      UpdateAutomation,
      ActivateAutomation,
      PauseAutomation,
      DeleteAutomation,
      EraseAutomation,
    ],
    keyOf: (cmd) => cmd.automationId,
    decide: {
      CreateAutomation: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Absent") {
          return yield* AutomationAlreadyExists.make({ automationId: cmd.automationId });
        }
        const violations = validateSpec(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidAutomationSpec.make({ violations: [...violations] });
        }

        return [
          AutomationCreated.make({
            automationId: cmd.automationId,
            workspaceId: cmd.workspaceId,
            spec: cmd.spec,
            status: cmd.activate === true ? "active" : "draft",
            version: 1,
          }),
        ];
      }),
      UpdateAutomation: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AutomationNotFound.make({ automationId: cmd.automationId });
        }
        if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== s.version) {
          return yield* VersionConflict.make({
            expected: cmd.expectedVersion,
            actual: s.version,
          });
        }
        const violations = validateSpec(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidAutomationSpec.make({ violations: [...violations] });
        }

        return [
          AutomationUpdated.make({
            workspaceId: cmd.workspaceId,
            spec: cmd.spec,
            version: s.version + 1,
          }),
        ];
      }),
      ActivateAutomation: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AutomationNotFound.make({ automationId: cmd.automationId });
        }

        if (s.status === "active") return [];
        return [
          AutomationActivated.make({
            workspaceId: cmd.workspaceId,
            version: s.version + 1,
          }),
        ];
      }),
      PauseAutomation: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AutomationNotFound.make({ automationId: cmd.automationId });
        }

        if (s.status === "paused") return [];
        return [
          AutomationPaused.make({
            workspaceId: cmd.workspaceId,
            version: s.version + 1,
          }),
        ];
      }),
      DeleteAutomation: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* AutomationNotFound.make({ automationId: cmd.automationId });
        }

        return [
          AutomationDeleted.make({ automationId: cmd.automationId, workspaceId: cmd.workspaceId }),
        ];
      }),
      EraseAutomation: (s, cmd) =>
        s._tag === "Absent" ? [] : [AutomationErased.make({ workspaceId: cmd.workspaceId })],
    },
    evolve: {
      AutomationCreated: (s, e, { at }) => foldAutomation.AutomationCreated(s, e, at),
      AutomationUpdated: (s, e, { at }) => foldAutomation.AutomationUpdated(s, e, at),
      AutomationActivated: (s, e, { at }) => foldAutomation.AutomationActivated(s, e, at),
      AutomationPaused: (s, e, { at }) => foldAutomation.AutomationPaused(s, e, at),
      AutomationDeleted: (s, e, { at }) => foldAutomation.AutomationDeleted(s, e, at),
      AutomationErased: () => foldAutomation.AutomationErased(),
    },
    reply: {
      CreateAutomation: (s) => ({
        automationId: s._tag === "Absent" ? AutomationId.make("deleted") : s.automationId,
        version: s._tag === "Present" ? s.version : 1,
        status:
          s._tag === "Present" && s.status === "active" ? ("active" as const) : ("draft" as const),
      }),
      UpdateAutomation: (s) => ({
        automationId: s._tag === "Absent" ? AutomationId.make("deleted") : s.automationId,
        version: s._tag === "Present" ? s.version : 1,
      }),
      ActivateAutomation: (s) => ({
        automationId: s._tag === "Absent" ? AutomationId.make("deleted") : s.automationId,
        status: "active" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
      PauseAutomation: (s) => ({
        automationId: s._tag === "Absent" ? AutomationId.make("deleted") : s.automationId,
        status: "paused" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
      DeleteAutomation: (s) => ({
        automationId: s._tag === "Absent" ? AutomationId.make("deleted") : s.automationId,
      }),
    },
    invariants: {
      VersionPositive: (s) => (s._tag === "Present" ? s.version >= 1 : true),
    },
  },
  {
    description:
      "An event or scheduled automation rule: its trigger, conditions, steps, lifecycle status, and optimistic concurrency version.",
  },
) {}
