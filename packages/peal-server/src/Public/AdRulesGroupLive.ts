import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type AdRuleActivitySummarySchema,
  type AdRuleSummarySchema,
  defaultAdRulesPageSize,
} from "peal-contract/AdRulesGroup";
import {
  AdRuleActivityNotFound,
  AdRuleActivityNotUndoable,
  AdRuleNotFound,
  IdempotencyKeyReused,
  InvalidAdRuleSpec,
  InvalidRequest,
  VersionConflict,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { AdRuleActivityId, AdRuleId } from "peal-domain-automations/AdRule/AdRule.id";
import { AdRuleSpec } from "peal-domain-automations/AdRule/AdRuleSpec";
import {
  type AdRuleActivityRow,
  type AdRuleRow,
  AdRuleStore,
} from "peal-domain-automations/AdRule/AdRuleStore";
import { undoAdRuleActivity } from "peal-domain-automations/AdRuleEngine";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicAdRule = typeof AdRuleSummarySchema.Type;
type PublicAdRuleActivity = typeof AdRuleActivitySummarySchema.Type;

const decodeSpec = Schema.decodeUnknownEffect(AdRuleSpec);

const parseIfMatchVersion = (
  raw: string | undefined,
): Effect.Effect<number | undefined, InvalidRequest> => {
  if (raw === undefined || raw.trim() === "") return Effect.undefined;
  const cleaned = raw.trim().replace(/^W\//iu, "").replaceAll('"', "");
  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return Effect.fail(
      InvalidRequest.make({
        field: "headers.if-match",
        issues: [
          {
            path: ["headers", "if-match"],
            message: "If-Match must be a positive integer version.",
          },
        ],
      }),
    );
  }
  return Effect.succeed(parsed);
};

const toPublicAdRule = (row: {
  readonly ruleId: string;
  readonly spec: AdRuleSpec;
  readonly status: "draft" | "active" | "paused";
  readonly version: number;
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
}): PublicAdRule => ({
  id: row.ruleId,
  name: row.spec.name,
  description: row.spec.description ?? null,
  adAccountId: row.spec.adAccountId,
  level: row.spec.level,
  every: row.spec.every,
  lookback: row.spec.lookback,
  filter: [...(row.spec.filter ?? [])],
  action: row.spec.action,
  cooldown: row.spec.cooldown ?? null,
  maxChangesPerDay: row.spec.maxChangesPerDay ?? null,
  status: row.status,
  version: row.version,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toPublicAdRuleFromRow = (row: AdRuleRow): PublicAdRule => toPublicAdRule(row);

const toPublicActivity = (row: AdRuleActivityRow): PublicAdRuleActivity => ({
  id: row.activityId,
  ruleId: row.ruleId,
  adAccountId: row.adAccountId,
  objectId: row.objectId,
  level: row.level,
  action: row.action,
  status: row.status,
  previousState: row.previousState,
  appliedState: row.appliedState,
  budgetRaiseAmount: row.budgetRaiseAmount,
  budgetRaisePercent: row.budgetRaisePercent,
  reason: row.reason,
  executedAt: row.executedAt,
  undoneAt: row.undoneAt,
});

/** Public REST handlers for `/api/v1/ads/rules`. */
export const AdRulesGroupLive = HttpApiBuilder.group(PublicApi, "adRules", (handlers) =>
  Effect.gen(function* () {
    const automations = yield* AutomationsApi.Client;
    const adRuleStore = yield* AdRuleStore;

    const readRule = (ruleId: string, asCaller: { readonly headers: Record<string, string> }) =>
      automations.AdRuleDetails.get(AdRuleId.make(ruleId), asCaller).pipe(
        answer({ AdRuleNotFound }),
        Effect.filterOrFail(
          (state) => state !== null && state._tag === "Present",
          () => AdRuleNotFound.make({ ruleId }),
        ),
      );

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const page = yield* automations
            .ListAdRules(
              {
                ...(query.status === undefined ? {} : { status: query.status }),
                ...(query.adAccountId === undefined ? {} : { adAccountId: query.adAccountId }),
                ...(query.level === undefined ? {} : { level: query.level }),
              },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicAdRuleFromRow),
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
            "adRules.create",
            headers["idempotency-key"],
            payload,
          );
          const ruleId = AdRuleId.make(`adr_${yield* idOf("adRule")}`);
          yield* automations
            .CreateAdRule(
              {
                ruleId,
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
                InvalidAdRuleSpec,
                AdRuleAlreadyExists: () => IdempotencyKeyReused.make({}),
              }),
            );
          const created = yield* readRule(ruleId, asCaller).pipe(Effect.orDie);

          return toPublicAdRule(created);
        }),
      )
      .handle(
        "listActivity",
        Effect.fn(function* ({ headers, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          // Enforce `automations:read` via ListAdRules gate
          yield* automations.ListAdRules({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const page = yield* adRuleStore.pageActivity({
            workspaceId,
            ruleId:
              query.ruleId === undefined ? Option.none() : Option.some(AdRuleId.make(query.ruleId)),
            adAccountId: Option.fromNullishOr(query.adAccountId),
            after: Option.fromNullishOr(query.cursor),
            take: query.limit ?? defaultAdRulesPageSize,
          });

          return {
            items: page.entries.map(toPublicActivity),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "undoActivity",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const activityId = AdRuleActivityId.make(params.activityId);
          const existing = yield* adRuleStore.getActivity(activityId);
          if (existing === null || existing.workspaceId !== workspaceId) {
            return yield* AdRuleActivityNotFound.make({ activityId });
          }
          // Verify caller has read access to the rule (and check workspace membership)
          yield* automations.ListAdRules({}, { ...asCaller, take: 1 }).pipe(answer({}));
          const now = yield* DateTime.now;
          const undone = yield* undoAdRuleActivity({ workspaceId, activityId, now }).pipe(
            Effect.mapError((err) =>
              err._tag === "AdRuleActivityNotFound"
                ? AdRuleActivityNotFound.make({ activityId: err.activityId })
                : AdRuleActivityNotUndoable.make({
                    activityId: err.activityId,
                    reason: err.reason,
                  }),
            ),
          );

          return toPublicActivity(undone);
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readRule(params.ruleId, asCaller);

          return toPublicAdRule(details);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const expectedVersion = yield* parseIfMatchVersion(headers["if-match"]);
          const spec = yield* decodeSpec(payload).pipe(Effect.orDie);
          const ruleId = AdRuleId.make(params.ruleId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "adRules.update",
            headers["idempotency-key"],
            { ruleId, expectedVersion, payload },
          );
          yield* automations
            .UpdateAdRule(
              {
                ruleId,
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
            .pipe(answer({ AdRuleNotFound, VersionConflict, InvalidAdRuleSpec }));
          const updated = yield* readRule(ruleId, asCaller);

          return toPublicAdRule(updated);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const ruleId = AdRuleId.make(params.ruleId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "adRules.delete",
            headers["idempotency-key"],
            { ruleId },
          );
          yield* automations
            .DeleteAdRule(
              { ruleId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ AdRuleNotFound }));
        }),
      )
      .handle(
        "activate",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const ruleId = AdRuleId.make(params.ruleId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "adRules.activate",
            headers["idempotency-key"],
            { ruleId },
          );
          yield* automations
            .ActivateAdRule(
              { ruleId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ AdRuleNotFound }));
          const details = yield* readRule(ruleId, asCaller);

          return toPublicAdRule(details);
        }),
      )
      .handle(
        "pause",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const ruleId = AdRuleId.make(params.ruleId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "adRules.pause",
            headers["idempotency-key"],
            { ruleId },
          );
          yield* automations
            .PauseAdRule(
              { ruleId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ AdRuleNotFound }));
          const details = yield* readRule(ruleId, asCaller);

          return toPublicAdRule(details);
        }),
      );
  }),
);
