import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  type AutomationActionLogSchema,
  type AutomationApprovalSummarySchema,
  type AutomationCheckSchema,
  type AutomationRunSchema,
  type AutomationSummarySchema,
  type AutomationTemplateSummarySchema,
  defaultAutomationsPageSize,
} from "peal-contract/AutomationsGroup";
import {
  AutomationApprovalAlreadyDecided,
  AutomationApprovalExpired,
  AutomationApprovalNotFound,
  AutomationNotFound,
  AutomationRunNotFound,
  AutomationTemplateNotFound,
  BuiltInTemplateImmutable,
  IdempotencyKeyReused,
  InvalidAdRuleSpec,
  InvalidAutomationSpec,
  InvalidRequest,
  VersionConflict,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { AdRuleId } from "peal-domain-automations/AdRule/AdRule.id";
import { AdRuleSpec, validateAdRuleSpec } from "peal-domain-automations/AdRule/AdRuleSpec";
import { backtestAdRule } from "peal-domain-automations/AdRuleEngine";
import { ApprovalId } from "peal-domain-automations/Approval/Approval.id";
import { type ApprovalRow, ApprovalStore } from "peal-domain-automations/Approval/ApprovalStore";
import { AutomationId } from "peal-domain-automations/Automation/Automation.id";
import type { AutomationRow } from "peal-domain-automations/Automation/AutomationIndex";
import { automationCatalog } from "peal-domain-automations/Catalog";
import { initialControls } from "peal-domain-automations/Controls/Controls.aggregate";
import { finalizeRejectedApproval, resumeApprovedRun } from "peal-domain-automations/Engine";
import {
  sampleFactsForEvent,
  sampleFactsForScheduledPost,
  simulateAutomation,
  validateSpec,
} from "peal-domain-automations/Evaluator";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { Triggers } from "peal-domain-automations/Ports/Triggers";
import { AutomationSpec } from "peal-domain-automations/RuleSpec";
import { RunId } from "peal-domain-automations/Run/Run.id";
import type { ActionRow, CheckRow, RunRow } from "peal-domain-automations/Run/RunStore";
import { SequenceId } from "peal-domain-automations/Sequence/Sequence.id";
import { SequenceSpec } from "peal-domain-automations/Sequence/SequenceSpec";
import { TemplateId } from "peal-domain-automations/Template/Template.id";
import {
  materializeTemplateSpec,
  type TemplateRow,
  TemplateStore,
} from "peal-domain-automations/Template/TemplateStore";
import { WorkflowId } from "peal-domain-automations/Workflow/Workflow.id";
import { WorkflowSpec } from "peal-domain-automations/Workflow/WorkflowGraph";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicSummary = typeof AutomationSummarySchema.Type;
type PublicRun = typeof AutomationRunSchema.Type;
type PublicCheck = typeof AutomationCheckSchema.Type;
type PublicAction = typeof AutomationActionLogSchema.Type;
type PublicApproval = typeof AutomationApprovalSummarySchema.Type;
type PublicTemplate = typeof AutomationTemplateSummarySchema.Type;

const decodeSpec = Schema.decodeUnknownEffect(AutomationSpec);
const decodeAdRuleSpec = Schema.decodeUnknownEffect(AdRuleSpec);
const decodeSequenceSpec = Schema.decodeUnknownEffect(SequenceSpec);
const decodeWorkflowSpec = Schema.decodeUnknownEffect(WorkflowSpec);

/** Parses an `If-Match` version header such as `3`, `"3"`, or `W/"3"` into a positive integer. */
const parseIfMatchVersion = (
  header: string | undefined,
): Effect.Effect<number | undefined, InvalidRequest> => {
  if (header === undefined) return Effect.undefined;
  const cleaned = header.trim().replace(/^W\//u, "").replaceAll(/^"|"$/gu, "");
  if (!/^\d+$/u.test(cleaned)) {
    return Effect.fail(
      InvalidRequest.make({
        field: "headers.if-match",
        issues: [
          { path: ["headers", "if-match"], message: "Expected an integer version in If-Match." },
        ],
      }),
    );
  }
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value) || value < 1) {
    return Effect.fail(
      InvalidRequest.make({
        field: "headers.if-match",
        issues: [{ path: ["headers", "if-match"], message: "Version in If-Match must be >= 1." }],
      }),
    );
  }
  return Effect.succeed(value);
};

const toSummaryFromRow = (row: AutomationRow): PublicSummary => ({
  id: row.automationId,
  kind: row.kind,
  name: row.name,
  description: row.description,
  status: row.status,
  version: row.version,
  eventType: row.eventType,
  scheduleInterval: row.scheduleInterval,
  spec: row.spec,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toSummaryFromView = (state: {
  readonly automationId: AutomationId;
  readonly spec: AutomationSpec;
  readonly status: "draft" | "active" | "paused";
  readonly version: number;
  readonly createdAt: PublicSummary["createdAt"];
  readonly updatedAt: PublicSummary["updatedAt"];
}): PublicSummary => ({
  id: state.automationId,
  kind: state.spec.kind,
  name: state.spec.name,
  description: state.spec.description ?? null,
  status: state.status,
  version: state.version,
  eventType: state.spec.trigger.type === "event" ? state.spec.trigger.event : null,
  scheduleInterval: state.spec.trigger.type === "schedule" ? state.spec.trigger.every : null,
  spec: state.spec,
  createdAt: state.createdAt,
  updatedAt: state.updatedAt,
});

const toPublicRun = (row: RunRow): PublicRun => ({
  id: row.runId,
  automationId: row.automationId,
  kind: row.kind,
  triggerType: row.triggerType,
  eventId: row.eventId,
  subjectId: row.subjectId,
  status: row.status,
  metered: row.metered,
  steps: row.steps,
  errorCode: row.errorCode,
  startedAt: row.startedAt,
  finishedAt: row.finishedAt,
});

const toPublicCheck = (row: CheckRow): PublicCheck => ({
  id: row.checkId,
  automationId: row.automationId,
  subjectId: row.subjectId,
  matched: row.matched,
  reason: row.reason,
  checkedAt: row.checkedAt,
});

const toPublicAction = (row: ActionRow): PublicAction => ({
  id: row.actionId,
  automationId: row.automationId,
  runId: row.runId,
  stepType: row.stepType,
  subjectId: row.subjectId,
  status: row.status,
  errorCode: row.errorCode,
  executedAt: row.executedAt,
});

const toPublicApproval = (row: ApprovalRow): PublicApproval => ({
  id: row.approvalId,
  automationId: row.automationId,
  runId: row.runId,
  stepIndex: row.stepIndex,
  actionType: row.actionType,
  title: row.title,
  summary: row.summary,
  status: row.status,
  decidedBy: row.decidedBy,
  decisionReason: row.decisionReason,
  expiresAt: row.expiresAt,
  decidedAt: row.decidedAt,
  createdAt: row.createdAt,
});

const toPublicTemplate = (row: TemplateRow): PublicTemplate => ({
  id: row.templateId,
  builtIn: row.builtIn,
  name: row.name,
  description: row.description,
  category: row.category,
  kind: row.kind,
  spec: row.spec,
  tags: [...row.tags],
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** Public HTTP handlers for `/api/v1/automations`. */
export const AutomationsGroupLive = HttpApiBuilder.group(PublicApi, "automations", (handlers) =>
  Effect.gen(function* () {
    const automations = yield* AutomationsApi.Client;
    const triggers = yield* Triggers;
    const approvalStore = yield* ApprovalStore;
    const templateStore = yield* TemplateStore;

    const readDetails = (
      automationId: string,
      asCaller: { readonly headers: ReturnType<typeof atSurface> },
    ) =>
      Effect.gen(function* () {
        const id = AutomationId.make(automationId);
        const state = yield* automations.AutomationDetails.get(id, asCaller).pipe(
          answer({ AutomationNotFound }),
        );
        if (state === null || state._tag !== "Present") {
          return yield* AutomationNotFound.make({ automationId });
        }

        return state;
      });

    const sampleFor = (
      workspaceId: Parameters<typeof triggers.recentSampleFacts>[0]["workspaceId"],
      spec: AutomationSpec,
    ) =>
      Effect.gen(function* () {
        if (spec.trigger.type === "event") {
          const recent = yield* triggers.recentSampleFacts({
            workspaceId,
            event: spec.trigger.event,
          });
          if (recent !== null) {
            return {
              triggerType: spec.trigger.event,
              source: "recent" as const,
              sample: recent,
            };
          }
          return {
            triggerType: spec.trigger.event,
            source: "synthetic" as const,
            sample: sampleFactsForEvent(spec.trigger.event),
          };
        }

        return {
          triggerType: `schedule:${spec.trigger.every}`,
          source: "synthetic" as const,
          sample: sampleFactsForScheduledPost(),
        };
      });

    return handlers
      .handle(
        "listTemplates",
        Effect.fn(function* ({ headers, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* automations.ListAutomations({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const page = yield* templateStore.pageTemplates({
            workspaceId,
            kind: Option.fromNullishOr(query.kind),
            category: Option.fromNullishOr(query.category),
            includeBuiltIn: query.includeBuiltIn ?? true,
            after: Option.fromNullishOr(query.cursor),
            take: query.limit ?? defaultAutomationsPageSize,
          });

          return {
            items: page.entries.map(toPublicTemplate),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "createTemplate",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          // Verify caller is authorized to manage automations in this workspace
          yield* automations.ListAutomations({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const { idOf } = yield* idempotency(
            workspaceId,
            "automations.templates.create",
            headers["idempotency-key"],
            payload,
          );
          const templateId = TemplateId.make(`tpl_${yield* idOf("template")}`);
          const existing = yield* templateStore.getTemplate(workspaceId, templateId);
          if (existing !== null) {
            return yield* IdempotencyKeyReused.make({});
          }
          const now = yield* DateTime.now;
          const row: TemplateRow = {
            templateId,
            workspaceId,
            builtIn: false,
            name: payload.name,
            description: payload.description ?? null,
            category: payload.category,
            kind: payload.kind,
            spec: payload.spec,
            tags: payload.tags === undefined ? [] : [...payload.tags],
            createdAt: now,
            updatedAt: now,
          };
          yield* templateStore.putTemplate(row);

          return toPublicTemplate(row);
        }),
      )
      .handle(
        "getTemplate",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* automations.ListAutomations({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const found = yield* templateStore.getTemplate(
            workspaceId,
            TemplateId.make(params.templateId),
          );
          if (found === null) {
            return yield* AutomationTemplateNotFound.make({ templateId: params.templateId });
          }

          return toPublicTemplate(found);
        }),
      )
      .handle(
        "updateTemplate",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* automations.ListAutomations({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const templateId = TemplateId.make(params.templateId);
          const found = yield* templateStore.getTemplate(workspaceId, templateId);
          if (found === null) {
            return yield* AutomationTemplateNotFound.make({ templateId });
          }
          if (found.builtIn) {
            return yield* BuiltInTemplateImmutable.make({ templateId });
          }
          const now = yield* DateTime.now;
          const updated: TemplateRow = {
            ...found,
            name: payload.name ?? found.name,
            description:
              payload.description === undefined ? found.description : payload.description,
            category: payload.category ?? found.category,
            spec: payload.spec ?? found.spec,
            tags: payload.tags === undefined ? found.tags : [...payload.tags],
            updatedAt: now,
          };
          yield* templateStore.putTemplate(updated);

          return toPublicTemplate(updated);
        }),
      )
      .handle(
        "removeTemplate",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* automations.ListAutomations({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const templateId = TemplateId.make(params.templateId);
          const found = yield* templateStore.getTemplate(workspaceId, templateId);
          if (found === null) {
            return yield* AutomationTemplateNotFound.make({ templateId });
          }
          if (found.builtIn) {
            return yield* BuiltInTemplateImmutable.make({ templateId });
          }
          yield* templateStore.removeTemplate(workspaceId, templateId);
        }),
      )
      .handle(
        "installTemplate",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const templateId = TemplateId.make(params.templateId);
          const found = yield* templateStore.getTemplate(workspaceId, templateId);
          if (found === null) {
            return yield* AutomationTemplateNotFound.make({ templateId });
          }
          const now = yield* DateTime.now;
          const results: Array<{
            readonly index: number;
            readonly ok: boolean;
            readonly id: string | null;
            readonly kind: TemplateRow["kind"];
            readonly errorCode: string | null;
            readonly violations: Array<string>;
          }> = [];

          for (let index = 0; index < payload.targets.length; index += 1) {
            const target = payload.targets[index]!;
            const overrides = target.overrides ?? {};
            const materialized = materializeTemplateSpec(found.spec, overrides);
            const candidate: Record<string, Schema.Json | undefined> = {};
            if (Predicate.isObjectOrArray(materialized)) {
              Object.assign(candidate, materialized);
            }
            if (target.name !== undefined) {
              candidate["name"] = target.name;
            }
            const { commandId, idOf } = yield* idempotency(
              workspaceId,
              `automations.templates.install.${index}`,
              headers["idempotency-key"],
              { templateId, index, candidate, at: DateTime.toEpochMillis(now) },
              templateId,
            );

            switch (found.kind) {
              case "event":
              case "schedule": {
                const decoded = yield* decodeSpec(candidate).pipe(
                  Effect.map((spec) => ({ ok: true as const, spec })),
                  Effect.orElseSucceed(() => ({ ok: false as const })),
                );
                if (!decoded.ok) {
                  results.push({
                    index,
                    ok: false,
                    id: null,
                    kind: found.kind,
                    errorCode: "invalid_automation_spec",
                    violations: ["Template overrides produced an invalid automation spec."],
                  });
                  break;
                }
                const automationId = AutomationId.make(`auto_${yield* idOf(`t${index}`)}`);
                const created = yield* automations
                  .CreateAutomation(
                    {
                      automationId,
                      workspaceId,
                      spec: decoded.spec,
                      ...(target.activate === undefined ? {} : { activate: target.activate }),
                    },
                    {
                      ...asCaller,
                      ...(commandId === undefined ? {} : { commandId }),
                      consistency: "strong",
                    },
                  )
                  .pipe(
                    Effect.as({ ok: true as const, id: automationId }),
                    Effect.catch((err) =>
                      Effect.succeed({
                        ok: false as const,
                        code: err._tag,
                        violations:
                          "violations" in err && Array.isArray(err.violations)
                            ? [...(err.violations as ReadonlyArray<string>)]
                            : [],
                      }),
                    ),
                  );
                results.push(
                  created.ok
                    ? {
                        index,
                        ok: true,
                        id: created.id,
                        kind: found.kind,
                        errorCode: null,
                        violations: [],
                      }
                    : {
                        index,
                        ok: false,
                        id: null,
                        kind: found.kind,
                        errorCode: created.code,
                        violations: created.violations,
                      },
                );
                break;
              }
              case "sequence": {
                const decoded = yield* decodeSequenceSpec(candidate).pipe(
                  Effect.map((spec) => ({ ok: true as const, spec })),
                  Effect.orElseSucceed(() => ({ ok: false as const })),
                );
                if (!decoded.ok) {
                  results.push({
                    index,
                    ok: false,
                    id: null,
                    kind: found.kind,
                    errorCode: "invalid_sequence_spec",
                    violations: ["Template overrides produced an invalid sequence spec."],
                  });
                  break;
                }
                const sequenceId = SequenceId.make(`seq_${yield* idOf(`t${index}`)}`);
                const created = yield* automations
                  .CreateSequence(
                    {
                      sequenceId,
                      workspaceId,
                      spec: decoded.spec,
                      ...(target.activate === undefined ? {} : { activate: target.activate }),
                    },
                    {
                      ...asCaller,
                      ...(commandId === undefined ? {} : { commandId }),
                      consistency: "strong",
                    },
                  )
                  .pipe(
                    Effect.as({ ok: true as const, id: sequenceId }),
                    Effect.catch((err) =>
                      Effect.succeed({
                        ok: false as const,
                        code: err._tag,
                        violations:
                          "violations" in err && Array.isArray(err.violations)
                            ? [...(err.violations as ReadonlyArray<string>)]
                            : [],
                      }),
                    ),
                  );
                results.push(
                  created.ok
                    ? {
                        index,
                        ok: true,
                        id: created.id,
                        kind: found.kind,
                        errorCode: null,
                        violations: [],
                      }
                    : {
                        index,
                        ok: false,
                        id: null,
                        kind: found.kind,
                        errorCode: created.code,
                        violations: created.violations,
                      },
                );
                break;
              }
              case "workflow": {
                const decoded = yield* decodeWorkflowSpec(candidate).pipe(
                  Effect.map((spec) => ({ ok: true as const, spec })),
                  Effect.orElseSucceed(() => ({ ok: false as const })),
                );
                if (!decoded.ok) {
                  results.push({
                    index,
                    ok: false,
                    id: null,
                    kind: found.kind,
                    errorCode: "invalid_workflow_graph",
                    violations: ["Template overrides produced an invalid workflow graph."],
                  });
                  break;
                }
                const workflowId = WorkflowId.make(`wf_${yield* idOf(`t${index}`)}`);
                const created = yield* automations
                  .CreateWorkflow(
                    {
                      workflowId,
                      workspaceId,
                      spec: decoded.spec,
                      ...(target.activate === undefined ? {} : { activate: target.activate }),
                    },
                    {
                      ...asCaller,
                      ...(commandId === undefined ? {} : { commandId }),
                      consistency: "strong",
                    },
                  )
                  .pipe(
                    Effect.as({ ok: true as const, id: workflowId }),
                    Effect.catch((err) =>
                      Effect.succeed({
                        ok: false as const,
                        code: err._tag,
                        violations:
                          "violations" in err && Array.isArray(err.violations)
                            ? [...(err.violations as ReadonlyArray<string>)]
                            : [],
                      }),
                    ),
                  );
                results.push(
                  created.ok
                    ? {
                        index,
                        ok: true,
                        id: created.id,
                        kind: found.kind,
                        errorCode: null,
                        violations: [],
                      }
                    : {
                        index,
                        ok: false,
                        id: null,
                        kind: found.kind,
                        errorCode: created.code,
                        violations: created.violations,
                      },
                );
                break;
              }
              case "ad_rule": {
                const decoded = yield* decodeAdRuleSpec(candidate).pipe(
                  Effect.map((spec) => ({ ok: true as const, spec })),
                  Effect.orElseSucceed(() => ({ ok: false as const })),
                );
                if (!decoded.ok) {
                  results.push({
                    index,
                    ok: false,
                    id: null,
                    kind: found.kind,
                    errorCode: "invalid_ad_rule_spec",
                    violations: ["Template overrides produced an invalid ad rule spec."],
                  });
                  break;
                }
                const ruleId = AdRuleId.make(`adr_${yield* idOf(`t${index}`)}`);
                const created = yield* automations
                  .CreateAdRule(
                    {
                      ruleId,
                      workspaceId,
                      spec: decoded.spec,
                      ...(target.activate === undefined ? {} : { activate: target.activate }),
                    },
                    {
                      ...asCaller,
                      ...(commandId === undefined ? {} : { commandId }),
                      consistency: "strong",
                    },
                  )
                  .pipe(
                    Effect.as({ ok: true as const, id: ruleId }),
                    Effect.catch((err) =>
                      Effect.succeed({
                        ok: false as const,
                        code: err._tag,
                        violations:
                          "violations" in err && Array.isArray(err.violations)
                            ? [...(err.violations as ReadonlyArray<string>)]
                            : [],
                      }),
                    ),
                  );
                results.push(
                  created.ok
                    ? {
                        index,
                        ok: true,
                        id: created.id,
                        kind: found.kind,
                        errorCode: null,
                        violations: [],
                      }
                    : {
                        index,
                        ok: false,
                        id: null,
                        kind: found.kind,
                        errorCode: created.code,
                        violations: created.violations,
                      },
                );
                break;
              }
            }
          }

          const succeededCount = results.filter((r) => r.ok).length;
          const failedCount = results.length - succeededCount;
          if (failedCount === 0) {
            return {
              outcome: "created" as const,
              templateId,
              kind: found.kind,
              succeededCount,
              failedCount,
              results,
            };
          }
          return {
            outcome: "partial" as const,
            templateId,
            kind: found.kind,
            succeededCount,
            failedCount,
            results,
          };
        }),
      )
      .handle(
        "controls",
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const state = yield* automations.WorkspaceControls.get(workspaceId, asCaller).pipe(
            answer({}),
          );

          return state ?? initialControls;
        }),
      )
      .handle(
        "updateControls",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.controls.update",
            headers["idempotency-key"],
            payload,
          );
          yield* automations
            .UpdateControls(
              {
                workspaceId,
                ...(payload.paused === undefined ? {} : { paused: payload.paused }),
                ...(payload.defaultDailyRaiseLimitPercent === undefined
                  ? {}
                  : { defaultDailyRaiseLimitPercent: payload.defaultDailyRaiseLimitPercent }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({}));
          const state = yield* automations.WorkspaceControls.get(workspaceId, asCaller).pipe(
            answer({}),
          );

          return state ?? initialControls;
        }),
      )
      .handle(
        "updateAdAccountControls",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.controls.adAccount",
            headers["idempotency-key"],
            payload,
          );
          yield* automations
            .UpdateAdAccountControl(
              {
                workspaceId,
                adAccountId: payload.adAccountId,
                ...(payload.paused === undefined ? {} : { paused: payload.paused }),
                ...(payload.dailyRaiseLimitPercent === undefined
                  ? {}
                  : { dailyRaiseLimitPercent: payload.dailyRaiseLimitPercent }),
                ...(payload.dailyRaiseLimitAmount === undefined
                  ? {}
                  : { dailyRaiseLimitAmount: payload.dailyRaiseLimitAmount }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({}));
          const state = yield* automations.WorkspaceControls.get(workspaceId, asCaller).pipe(
            answer({}),
          );

          return state ?? initialControls;
        }),
      )
      .handle(
        "backtestSpec",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const controls =
            (yield* automations.WorkspaceControls.get(workspaceId, asCaller).pipe(answer({}))) ??
            initialControls;
          const spec = yield* decodeAdRuleSpec(payload.spec).pipe(Effect.orDie);
          const violations = validateAdRuleSpec(spec);
          if (violations.length > 0) {
            return yield* InvalidAdRuleSpec.make({ violations: [...violations] });
          }
          const acct = controls.adAccounts[spec.adAccountId];
          const limitPct =
            acct !== undefined
              ? acct.dailyRaiseLimitPercent
              : controls.defaultDailyRaiseLimitPercent;
          const limitAmt = acct?.dailyRaiseLimitAmount ?? null;
          return yield* backtestAdRule({
            workspaceId,
            spec,
            days: payload.days ?? 30,
            dailyRaiseLimitPercent: limitPct,
            dailyRaiseLimitAmount: limitAmt,
          });
        }),
      )
      .handle(
        "catalog",
        Effect.fn(function* ({ headers, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          // Enforce automations:read permission via a minimal list query
          yield* automations.ListAutomations({}, { ...asCaller, take: 1 }).pipe(answer({}));

          return automationCatalog;
        }),
      )
      .handle(
        "actions",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const page = yield* automations
            .ListActions(
              query.automationId === undefined
                ? {}
                : { automationId: AutomationId.make(query.automationId) },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicAction),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "previewSpec",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* automations.ListAutomations({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const spec = yield* decodeSpec(payload.spec).pipe(Effect.orDie);
          const violations = validateSpec(spec);
          if (violations.length > 0) {
            return yield* InvalidAutomationSpec.make({ violations: [...violations] });
          }
          const resolved =
            payload.sample !== undefined
              ? payload.sample
              : (yield* sampleFor(workspaceId, spec)).sample;

          const result = simulateAutomation(spec, resolved);
          return { ...result, sample: resolved };
        }),
      )
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const page = yield* automations
            .ListAutomations(
              {
                ...(query.kind === undefined ? {} : { kind: query.kind }),
                ...(query.status === undefined ? {} : { status: query.status }),
              },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toSummaryFromRow),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const { activate, ...specInput } = payload;
          const spec = yield* decodeSpec(specInput).pipe(Effect.orDie);
          const { commandId, idOf } = yield* idempotency(
            workspaceId,
            "automations.create",
            headers["idempotency-key"],
            payload,
          );
          const automationId = AutomationId.make(`auto_${yield* idOf("automation")}`);
          yield* automations
            .CreateAutomation(
              {
                automationId,
                workspaceId,
                spec,
                ...(activate === undefined ? {} : { activate }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                InvalidAutomationSpec,
                AutomationAlreadyExists: () => IdempotencyKeyReused.make({}),
              }),
            );
          const created = yield* readDetails(automationId, asCaller).pipe(Effect.orDie);

          return toSummaryFromView(created);
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readDetails(params.automationId, asCaller);

          return toSummaryFromView(details);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const expectedVersion = yield* parseIfMatchVersion(headers["if-match"]);
          const spec = yield* decodeSpec(payload).pipe(Effect.orDie);
          const automationId = AutomationId.make(params.automationId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.update",
            headers["idempotency-key"],
            { automationId, expectedVersion, payload },
          );
          yield* automations
            .UpdateAutomation(
              {
                automationId,
                workspaceId,
                spec,
                ...(expectedVersion === undefined ? {} : { expectedVersion }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                AutomationNotFound,
                VersionConflict,
                InvalidAutomationSpec,
              }),
            );
          const updated = yield* readDetails(automationId, asCaller);

          return toSummaryFromView(updated);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const automationId = AutomationId.make(params.automationId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.delete",
            headers["idempotency-key"],
            { automationId },
          );
          yield* automations
            .DeleteAutomation(
              { automationId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ AutomationNotFound }));
        }),
      )
      .handle(
        "activate",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const automationId = AutomationId.make(params.automationId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.activate",
            headers["idempotency-key"],
            { automationId },
          );
          yield* automations
            .ActivateAutomation(
              { automationId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ AutomationNotFound }));
          const details = yield* readDetails(automationId, asCaller);

          return toSummaryFromView(details);
        }),
      )
      .handle(
        "pause",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const automationId = AutomationId.make(params.automationId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.pause",
            headers["idempotency-key"],
            { automationId },
          );
          yield* automations
            .PauseAutomation(
              { automationId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ AutomationNotFound }));
          const details = yield* readDetails(automationId, asCaller);

          return toSummaryFromView(details);
        }),
      )
      .handle(
        "listRuns",
        Effect.fn(function* ({ headers, params, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* readDetails(params.automationId, asCaller);
          const page = yield* automations
            .ListRuns(
              {
                automationId: AutomationId.make(params.automationId),
              },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicRun),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "getRun",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* readDetails(params.automationId, asCaller);
          const state = yield* automations.RunDetails.get(RunId.make(params.runId), asCaller).pipe(
            answer({ RunNotFound: () => AutomationRunNotFound.make({ runId: params.runId }) }),
          );
          if (
            state === null ||
            state._tag !== "Present" ||
            state.automationId !== params.automationId
          ) {
            return yield* AutomationRunNotFound.make({ runId: params.runId });
          }

          return toPublicRun(state);
        }),
      )
      .handle(
        "listChecks",
        Effect.fn(function* ({ headers, params, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* readDetails(params.automationId, asCaller);
          const page = yield* automations
            .ListChecks(
              {
                automationId: AutomationId.make(params.automationId),
              },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicCheck),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "testSample",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readDetails(params.automationId, asCaller);
          const resolved = yield* sampleFor(workspaceId, details.spec);

          return {
            automationId: details.automationId,
            ...resolved,
          };
        }),
      )
      .handle(
        "test",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readDetails(params.automationId, asCaller);
          const resolved =
            payload.sample !== undefined
              ? payload.sample
              : (yield* sampleFor(workspaceId, details.spec)).sample;

          const result = simulateAutomation(details.spec, resolved);
          return { ...result, sample: resolved };
        }),
      )
      .handle(
        "preview",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readDetails(params.automationId, asCaller);
          const resolved =
            payload.sample !== undefined
              ? payload.sample
              : (yield* sampleFor(workspaceId, details.spec)).sample;

          const result = simulateAutomation(details.spec, resolved);
          return { ...result, sample: resolved };
        }),
      )
      .handle(
        "backtest",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const controls =
            (yield* automations.WorkspaceControls.get(workspaceId, asCaller).pipe(answer({}))) ??
            initialControls;
          const rule = yield* automations.AdRuleDetails.get(
            AdRuleId.make(params.automationId),
            asCaller,
          ).pipe(
            answer({
              AdRuleNotFound: () => AutomationNotFound.make({ automationId: params.automationId }),
            }),
          );
          if (rule === null || rule._tag !== "Present") {
            return yield* AutomationNotFound.make({ automationId: params.automationId });
          }
          const acct = controls.adAccounts[rule.spec.adAccountId];
          const limitPct =
            acct !== undefined
              ? acct.dailyRaiseLimitPercent
              : controls.defaultDailyRaiseLimitPercent;
          const limitAmt = acct?.dailyRaiseLimitAmount ?? null;
          return yield* backtestAdRule({
            workspaceId,
            spec: rule.spec,
            days: payload.days ?? 30,
            dailyRaiseLimitPercent: limitPct,
            dailyRaiseLimitAmount: limitAmt,
          });
        }),
      )
      .handle(
        "listApprovals",
        Effect.fn(function* ({ headers, params, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* readDetails(params.automationId, asCaller);
          const page = yield* automations
            .ListApprovals(
              {
                automationId: AutomationId.make(params.automationId),
                ...(query.status === undefined ? {} : { status: query.status }),
              },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicApproval),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "getApproval",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* readDetails(params.automationId, asCaller);
          const approvalId = ApprovalId.make(params.approvalId);
          const found = yield* approvalStore.getApproval(approvalId);
          if (
            found === null ||
            found.workspaceId !== workspaceId ||
            found.automationId !== params.automationId
          ) {
            return yield* AutomationApprovalNotFound.make({ approvalId });
          }

          return toPublicApproval(found);
        }),
      )
      .handle(
        "approveRequest",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* readDetails(params.automationId, asCaller);
          const approvalId = ApprovalId.make(params.approvalId);
          const automationId = AutomationId.make(params.automationId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.approvals.approve",
            headers["idempotency-key"],
            { automationId, approvalId, payload },
          );
          yield* automations
            .ApproveRequest(
              {
                approvalId,
                workspaceId,
                automationId,
                ...(payload.note === undefined ? {} : { note: payload.note }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                ApprovalNotFound: (err) =>
                  AutomationApprovalNotFound.make({ approvalId: err.approvalId }),
                ApprovalAlreadyDecided: (err) =>
                  AutomationApprovalAlreadyDecided.make({
                    approvalId: err.approvalId,
                    status: err.status,
                  }),
                ApprovalExpired: (err) =>
                  AutomationApprovalExpired.make({
                    approvalId: err.approvalId,
                    expiresAt: err.expiresAt,
                  }),
              }),
            );
          const now = yield* DateTime.now;
          const existing = yield* approvalStore.getApproval(approvalId);
          if (existing === null) {
            return yield* AutomationApprovalNotFound.make({ approvalId });
          }
          const updated: ApprovalRow = {
            ...existing,
            status: "approved",
            decisionReason: payload.note ?? existing.decisionReason,
            decidedAt: existing.decidedAt ?? now,
          };
          yield* approvalStore.putApproval(updated);
          yield* resumeApprovedRun({ approval: updated, now });

          return toPublicApproval(updated);
        }),
      )
      .handle(
        "rejectRequest",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          yield* readDetails(params.automationId, asCaller);
          const approvalId = ApprovalId.make(params.approvalId);
          const automationId = AutomationId.make(params.automationId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "automations.approvals.reject",
            headers["idempotency-key"],
            { automationId, approvalId, payload },
          );
          yield* automations
            .RejectRequest(
              {
                approvalId,
                workspaceId,
                automationId,
                ...(payload.reason === undefined ? {} : { reason: payload.reason }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                ApprovalNotFound: (err) =>
                  AutomationApprovalNotFound.make({ approvalId: err.approvalId }),
                ApprovalAlreadyDecided: (err) =>
                  AutomationApprovalAlreadyDecided.make({
                    approvalId: err.approvalId,
                    status: err.status,
                  }),
              }),
            );
          const now = yield* DateTime.now;
          const existing = yield* approvalStore.getApproval(approvalId);
          if (existing === null) {
            return yield* AutomationApprovalNotFound.make({ approvalId });
          }
          const updated: ApprovalRow = {
            ...existing,
            status: "rejected",
            decisionReason: payload.reason ?? existing.decisionReason,
            decidedAt: existing.decidedAt ?? now,
          };
          yield* approvalStore.putApproval(updated);
          yield* finalizeRejectedApproval({ approval: updated, now });

          return toPublicApproval(updated);
        }),
      );
  }),
);
