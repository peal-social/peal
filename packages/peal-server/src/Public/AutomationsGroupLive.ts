import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Schema from "effect/Schema";
import type {
  AutomationActionLogSchema,
  AutomationCheckSchema,
  AutomationRunSchema,
  AutomationSummarySchema,
} from "peal-contract/AutomationsGroup";
import {
  AutomationNotFound,
  AutomationRunNotFound,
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
import { AutomationId } from "peal-domain-automations/Automation/Automation.id";
import type { AutomationRow } from "peal-domain-automations/Automation/AutomationIndex";
import { automationCatalog } from "peal-domain-automations/Catalog";
import { initialControls } from "peal-domain-automations/Controls/Controls.aggregate";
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
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicSummary = typeof AutomationSummarySchema.Type;
type PublicRun = typeof AutomationRunSchema.Type;
type PublicCheck = typeof AutomationCheckSchema.Type;
type PublicAction = typeof AutomationActionLogSchema.Type;

const decodeSpec = Schema.decodeUnknownEffect(AutomationSpec);
const decodeAdRuleSpec = Schema.decodeUnknownEffect(AdRuleSpec);

/** Parses an `If-Match` version header such as `3`, `"3"`, or `W/"3"` into a positive integer. */
const parseIfMatchVersion = (
  header: string | undefined,
): Effect.Effect<number | undefined, InvalidRequest> => {
  if (header === undefined) return Effect.succeed(undefined);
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

/** Public HTTP handlers for `/api/v1/automations`. */
export const AutomationsGroupLive = HttpApiBuilder.group(PublicApi, "automations", (handlers) =>
  Effect.gen(function* () {
    const automations = yield* AutomationsApi.Client;
    const triggers = yield* Triggers;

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
          const { commandId } = idempotency(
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
          const { commandId } = idempotency(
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
          const { commandId, idOf } = idempotency(
            workspaceId,
            "automations.create",
            headers["idempotency-key"],
            payload,
          );
          const automationId = AutomationId.make(`auto_${idOf("automation")}`);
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
          const { commandId } = idempotency(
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
          const { commandId } = idempotency(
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
          const { commandId } = idempotency(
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
          const { commandId } = idempotency(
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
      );
  }),
);
