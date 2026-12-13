import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type AdAudience,
  type AdSavedAudience,
  defaultAudiencePageSize,
} from "peal-contract/AdsSchemasC1";
import { AdAccountNotFound, AdNetworkRefused, AdObjectNotFound } from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import {
  AdAccountId,
  networkAccountOf,
  workspaceOf as workspaceOfAdAccount,
} from "peal-domain-ads/AdAccount/AdAccount.id";
import { Gate } from "peal-domain-ads/Placement/Gate";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { hashAudienceUsers } from "../Ads/AudienceHashing.ts";
import type { ManagedAudience, ManagedSavedAudience } from "../Ads/ManagementTypes.ts";
import { Reaching } from "../Ads/NetworkLive.ts";
import {
  canPauseOrDeleteAds,
  canReadAds,
  mapNetworkError,
  requireManagementOp,
  requirePermission,
} from "./AdsManagementHelpers.ts";
import { AdsAnswers } from "./Answering.ts";
import { answer, atSurface, callerOf } from "./Domain.ts";

const accountIdIn = (
  raw: string,
  workspaceId: WorkspaceId,
): Effect.Effect<AdAccountId, AdAccountNotFound> => {
  const parsed = Schema.decodeOption(AdAccountId)(raw);
  if (Option.isNone(parsed) || workspaceOfAdAccount(parsed.value) !== workspaceId) {
    return Effect.fail(AdAccountNotFound.make({ adAccountId: raw }));
  }
  return Effect.succeed(parsed.value);
};

const toAudience = (adAccountId: AdAccountId, row: ManagedAudience): AdAudience => ({
  id: row.id,
  adAccountId,
  name: row.name,
  description: row.description,
  subtype: row.subtype,
  approximateCountLowerBound: row.approximateCountLowerBound,
  approximateCountUpperBound: row.approximateCountUpperBound,
  customerFileSource: row.customerFileSource,
  status: row.status,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toSavedAudience = (adAccountId: AdAccountId, row: ManagedSavedAudience): AdSavedAudience => ({
  id: row.id,
  adAccountId,
  name: row.name,
  description: row.description,
  approximateCountLowerBound: row.approximateCountLowerBound,
  approximateCountUpperBound: row.approximateCountUpperBound,
  targeting: row.targeting,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/**
 * Handlers for targeting discovery (interests, search, browse, reach estimate,
 * bid pricing) and custom & saved audiences (`/api/v1/ads/*`).
 */
export const AdsTargetingGroupLive = HttpApiBuilder.group(PublicApi, "adsTargeting", (handlers) =>
  Effect.gen(function* () {
    const answers = yield* AdsAnswers;
    const reaching = yield* Reaching;
    const gate = yield* Gate;

    const connectedAccount = Effect.fn(function* (
      adAccountId: AdAccountId,
      requestHeaders: Parameters<typeof atSurface>[1],
    ) {
      const state = yield* answers.Account.get(adAccountId, {
        headers: atSurface("api", requestHeaders),
      }).pipe(answer({ AdAccountNotFound }));
      if (state === null || state._tag !== "Connected") {
        return yield* AdAccountNotFound.make({ adAccountId });
      }

      return state;
    });

    const reachFor = (adAccountId: AdAccountId, objectKind?: string, objectId?: string) =>
      reaching
        .reach(networkAccountOf(adAccountId), adAccountId)
        .pipe(Effect.mapError(mapNetworkError(adAccountId, objectKind, objectId)));

    return handlers
      .handle(
        "searchInterests",
        Effect.fn(function* ({ headers, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId);
          const op = yield* requireManagementOp(adapter, "searchTargeting");
          const items = yield* op({
            ...reach,
            q: query.q,
            type: "interest",
            limit: query.limit,
          }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return { adAccountId, items: [...items] };
        }),
      )
      .handle(
        "searchTargeting",
        Effect.fn(function* ({ headers, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId);
          const op = yield* requireManagementOp(adapter, "searchTargeting");
          const items = yield* op({
            ...reach,
            q: query.q,
            type: query.type,
            limit: query.limit,
          }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return { adAccountId, items: [...items] };
        }),
      )
      .handle(
        "browseTargeting",
        Effect.fn(function* ({ headers, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId);
          const op = yield* requireManagementOp(adapter, "browseTargeting");
          const items = yield* op({
            ...reach,
            type: query.type,
            limit: query.limit,
          }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return { adAccountId, items: [...items] };
        }),
      )
      .handle(
        "estimateReach",
        Effect.fn(function* ({ headers, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId);
          const op = yield* requireManagementOp(adapter, "estimateReach");
          const est = yield* op({
            ...reach,
            targeting: payload.targeting,
            optimizationGoal: payload.optimizationGoal,
          }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return { adAccountId, ...est };
        }),
      )
      .handle(
        "estimateBidPricing",
        Effect.fn(function* ({ headers, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          const account = yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId);
          const op = yield* requireManagementOp(adapter, "estimateBidPricing");
          const currency = payload.currency ?? account.currency;
          const est = yield* op({
            ...reach,
            targeting: payload.targeting,
            optimizationGoal: payload.optimizationGoal,
            currency,
          }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return { adAccountId, currency, ...est };
        }),
      )
      .handle(
        "listAudiences",
        Effect.fn(function* ({ headers, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId);
          const op = yield* requireManagementOp(adapter, "listAudiences");
          const page = yield* op({
            ...reach,
            limit: query.limit ?? defaultAudiencePageSize,
            ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
          }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return {
            items: page.items.map((row) => toAudience(adAccountId, row)),
            nextCursor: page.nextCursor,
          };
        }),
      )
      .handle(
        "createAudience",
        Effect.fn(function* ({ headers, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          // Customer-list audiences must explicitly declare sourcing & consent compliance.
          if (payload.subtype === "custom") {
            if (payload.customerFileSource === undefined || payload.consentConfirmed !== true) {
              return yield* AdNetworkRefused.make({
                kind: "invalidInput",
                networkCode: "audience_compliance_required",
              });
            }
          }
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "audience");
          const op = yield* requireManagementOp(adapter, "createAudience");
          const created = yield* gate
            .serial(
              networkAccountOf(adAccountId),
              op({
                ...reach,
                name: payload.name,
                description: payload.description,
                subtype: payload.subtype,
                customerFileSource: payload.customerFileSource,
                retentionDays: payload.retentionDays,
                pixelId: payload.pixelId,
                lookalikeOriginAudienceId: payload.lookalikeOriginAudienceId,
                lookalikeCountry: payload.lookalikeCountry,
                lookalikeRatio: payload.lookalikeRatio,
              }),
            )
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "audience")));

          return toAudience(adAccountId, created);
        }),
      )
      .handle(
        "getAudience",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "audience", params.audienceId);
          const op = yield* requireManagementOp(adapter, "getAudience");
          const found = yield* op({ ...reach, audienceId: params.audienceId }).pipe(
            Effect.mapError(mapNetworkError(adAccountId, "audience", params.audienceId)),
          );
          if (found === null) {
            return yield* AdObjectNotFound.make({
              objectKind: "audience",
              objectId: params.audienceId,
            });
          }

          return toAudience(adAccountId, found);
        }),
      )
      .handle(
        "updateAudience",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "audience", params.audienceId);
          const op = yield* requireManagementOp(adapter, "updateAudience");
          const updated = yield* gate
            .serial(
              networkAccountOf(adAccountId),
              op({
                ...reach,
                audienceId: params.audienceId,
                name: payload.name,
                description: payload.description,
              }),
            )
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "audience", params.audienceId)));

          return toAudience(adAccountId, updated);
        }),
      )
      .handle(
        "deleteAudience",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "audience", params.audienceId);
          const op = yield* requireManagementOp(adapter, "deleteAudience");
          yield* gate
            .serial(networkAccountOf(adAccountId), op({ ...reach, audienceId: params.audienceId }))
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "audience", params.audienceId)));
        }),
      )
      .handle(
        "addAudienceUsers",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "audience", params.audienceId);
          const op = yield* requireManagementOp(adapter, "addAudienceUsers");
          // Hash ALL PII server-side with SHA-256 before passing to any adapter.
          const { hashed, invalidCount } = yield* hashAudienceUsers(payload.users);
          if (hashed.length === 0) {
            return yield* AdNetworkRefused.make({
              kind: "invalidInput",
              networkCode: "no_valid_audience_records",
            });
          }
          const reply = yield* gate
            .serial(
              networkAccountOf(adAccountId),
              op({
                ...reach,
                audienceId: params.audienceId,
                customerFileSource: payload.customerFileSource,
                users: hashed,
              }),
            )
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "audience", params.audienceId)));

          return {
            audienceId: params.audienceId,
            adAccountId,
            receivedCount: reply.receivedCount,
            invalidCount,
            hashedServerSide: true as const,
            sessionId: reply.sessionId,
          };
        }),
      )
      .handle(
        "removeAudienceUsers",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "audience", params.audienceId);
          const op = yield* requireManagementOp(adapter, "removeAudienceUsers");
          // Hash ALL PII server-side with SHA-256 before passing to any adapter.
          const { hashed, invalidCount } = yield* hashAudienceUsers(payload.users);
          if (hashed.length === 0) {
            return yield* AdNetworkRefused.make({
              kind: "invalidInput",
              networkCode: "no_valid_audience_records",
            });
          }
          const reply = yield* gate
            .serial(
              networkAccountOf(adAccountId),
              op({
                ...reach,
                audienceId: params.audienceId,
                customerFileSource: payload.customerFileSource,
                users: hashed,
              }),
            )
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "audience", params.audienceId)));

          return {
            audienceId: params.audienceId,
            adAccountId,
            receivedCount: reply.receivedCount,
            invalidCount,
            hashedServerSide: true as const,
            sessionId: reply.sessionId,
          };
        }),
      )
      .handle(
        "addAudienceCompanies",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "audience", params.audienceId);
          const op = yield* requireManagementOp(adapter, "addAudienceCompanies");
          const reply = yield* gate
            .serial(
              networkAccountOf(adAccountId),
              op({
                ...reach,
                audienceId: params.audienceId,
                companies: payload.companies,
              }),
            )
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "audience", params.audienceId)));

          return {
            audienceId: params.audienceId,
            adAccountId,
            receivedCount: reply.receivedCount,
          };
        }),
      )
      .handle(
        "listSavedAudiences",
        Effect.fn(function* ({ headers, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId);
          const op = yield* requireManagementOp(adapter, "listSavedAudiences");
          const page = yield* op({
            ...reach,
            limit: query.limit ?? defaultAudiencePageSize,
            ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
          }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return {
            items: page.items.map((row) => toSavedAudience(adAccountId, row)),
            nextCursor: page.nextCursor,
          };
        }),
      );
  }),
);
