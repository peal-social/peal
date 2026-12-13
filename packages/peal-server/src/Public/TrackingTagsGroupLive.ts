import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AdTrackingTag } from "peal-contract/AdsSchemasC2";
import { AdAccountNotFound } from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import {
  AdAccountId,
  networkAccountOf,
  workspaceOf as workspaceOfAdAccount,
} from "peal-domain-ads/AdAccount/AdAccount.id";
import { Gate } from "peal-domain-ads/Placement/Gate";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { computeEventMatchQuality, hashConversionEvent } from "../Ads/AudienceHashing.ts";
import { ConversionDedup } from "../Ads/ConversionDedup.ts";
import type { ManagedTrackingTag } from "../Ads/ManagementTypes.ts";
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

const toTrackingTag = (adAccountId: AdAccountId, row: ManagedTrackingTag): AdTrackingTag => ({
  id: row.id,
  adAccountId,
  name: row.name,
  platform: row.platform,
  status: row.status,
  snippet: row.snippet,
  automaticMatchingEnabled: row.automaticMatchingEnabled,
  lastFiredAt: row.lastFiredAt,
  createdAt: row.createdAt,
});

/**
 * Handlers for Pixels / Tracking Tags under `/api/v1/social-accounts/:socialAccountId/tracking-tags/*`.
 */
export const TrackingTagsGroupLive = HttpApiBuilder.group(PublicApi, "trackingTags", (handlers) =>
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
        "listTrackingTags",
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
          const op = yield* requireManagementOp(adapter, "listTrackingTags");
          const tags = yield* op(reach).pipe(Effect.mapError(mapNetworkError(adAccountId)));

          return { items: tags.map((row) => toTrackingTag(adAccountId, row)) };
        }),
      )
      .handle(
        "createTrackingTag",
        Effect.fn(function* ({ headers, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "trackingTag");
          const op = yield* requireManagementOp(adapter, "createTrackingTag");
          const created = yield* gate
            .serial(networkAccountOf(adAccountId), op({ ...reach, name: payload.name }))
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "trackingTag")));

          return toTrackingTag(adAccountId, created);
        }),
      )
      .handle(
        "updateTrackingTag",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "trackingTag", params.tagId);
          const op = yield* requireManagementOp(adapter, "updateTrackingTag");
          const updated = yield* gate
            .serial(
              networkAccountOf(adAccountId),
              op({
                ...reach,
                tagId: params.tagId,
                name: payload.name,
                automaticMatchingEnabled: payload.automaticMatchingEnabled,
              }),
            )
            .pipe(Effect.mapError(mapNetworkError(adAccountId, "trackingTag", params.tagId)));

          return toTrackingTag(adAccountId, updated);
        }),
      )
      .handle(
        "getTrackingTagDiagnostics",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "trackingTag", params.tagId);
          const op = yield* requireManagementOp(adapter, "getTrackingTagDiagnostics");
          const checks = yield* op({ ...reach, tagId: params.tagId }).pipe(
            Effect.mapError(mapNetworkError(adAccountId, "trackingTag", params.tagId)),
          );

          return { tagId: params.tagId, adAccountId, checks: [...checks] };
        }),
      )
      .handle(
        "getTrackingTagStats",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "trackingTag", params.tagId);
          const op = yield* requireManagementOp(adapter, "getTrackingTagStats");
          const stats = yield* op({ ...reach, tagId: params.tagId }).pipe(
            Effect.mapError(mapNetworkError(adAccountId, "trackingTag", params.tagId)),
          );

          return { tagId: params.tagId, adAccountId, stats: [...stats] };
        }),
      )
      .handle(
        "getTrackingTagEvents",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          yield* requirePermission(actor, workspaceId, canReadAds);
          const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
          yield* connectedAccount(adAccountId, request.headers);
          const { adapter, reach } = yield* reachFor(adAccountId, "trackingTag", params.tagId);
          const op = yield* requireManagementOp(adapter, "getTrackingTagStats");
          const stats = yield* op({ ...reach, tagId: params.tagId }).pipe(
            Effect.mapError(mapNetworkError(adAccountId, "trackingTag", params.tagId)),
          );

          return {
            tagId: params.tagId,
            adAccountId,
            events: stats.map((s) => ({
              eventName: s.event,
              count: s.count,
              lastSeenAt: null,
            })),
          };
        }),
      );
  }),
);

/**
 * Handler for `POST /api/v1/events`: deduplicated server-side Conversions API
 * forwarding with SHA-256 PII hashing, test mode, and Event Match Quality feedback.
 */
export const ConversionEventsGroupLive = HttpApiBuilder.group(
  PublicApi,
  "conversionEvents",
  (handlers) =>
    Effect.gen(function* () {
      const answers = yield* AdsAnswers;
      const reaching = yield* Reaching;
      const conversionDedup = yield* ConversionDedup;

      return handlers.handle(
        "sendConversionEvents",
        Effect.fn(function* ({ headers, payload, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: true },
          );
          yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
          const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
          const accountState = yield* answers.Account.get(adAccountId, {
            headers: atSurface("api", request.headers),
          }).pipe(answer({ AdAccountNotFound }));
          if (accountState === null || accountState._tag !== "Connected") {
            return yield* AdAccountNotFound.make({ adAccountId });
          }

          // Deduplicate within the batch AND against previously forwarded eventIds.
          const now = yield* DateTime.now;
          const firstByEventId = new Map<string, (typeof payload.events)[number]>();
          for (const event of payload.events) {
            if (!firstByEventId.has(event.eventId)) {
              firstByEventId.set(event.eventId, event);
            }
          }
          const freshIds = yield* conversionDedup.claimNewEvents({
            workspaceId,
            adAccountId,
            tagId: payload.tagId,
            eventIds: [...firstByEventId.keys()],
            recordedAt: now,
          });
          const toForward = yield* Effect.forEach(
            [...firstByEventId.values()].filter((e) => freshIds.has(e.eventId)),
            hashConversionEvent,
            { concurrency: "unbounded" },
          );
          const deduplicatedCount = payload.events.length - toForward.length;

          const emq = computeEventMatchQuality(
            toForward.length > 0
              ? toForward
              : yield* Effect.forEach(payload.events, hashConversionEvent, {
                  concurrency: "unbounded",
                }),
          );

          let forwardedCount = 0;
          if (toForward.length > 0) {
            // Events the network did not take (or may not have) are not
            // counted as sent: sent again, they are forwarded again, and the
            // network keeps one per event id.
            const reply = yield* Effect.gen(function* () {
              const { adapter, reach } = yield* reaching
                .reach(networkAccountOf(adAccountId), adAccountId)
                .pipe(Effect.mapError(mapNetworkError(adAccountId, "trackingTag", payload.tagId)));
              const op = yield* requireManagementOp(adapter, "sendConversionEvents");
              return yield* op({
                ...reach,
                tagId: payload.tagId,
                testEventCode: payload.testEventCode,
                events: toForward,
              }).pipe(Effect.mapError(mapNetworkError(adAccountId, "trackingTag", payload.tagId)));
            }).pipe(
              Effect.onError(() =>
                conversionDedup.releaseEvents({
                  workspaceId,
                  adAccountId,
                  tagId: payload.tagId,
                  eventIds: [...freshIds],
                }),
              ),
            );
            forwardedCount = reply.receivedCount;
          }

          return {
            adAccountId,
            tagId: payload.tagId,
            forwardedCount,
            deduplicatedCount,
            hashedServerSide: true as const,
            testMode: payload.testEventCode !== undefined && payload.testEventCode.trim() !== "",
            eventMatchQualityScore: emq.score,
            eventMatchQualityHints: [...emq.hints],
          };
        }),
      );
    }),
);
