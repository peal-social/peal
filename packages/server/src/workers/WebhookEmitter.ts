import type { WorkspaceId } from "@peal/shared/Ids";
import type { ToldWebhookEvent } from "@peal/shared/WebhookEvents";
import { WebhookDeliveryBody } from "@peal/shared/WebhookEvents";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import type { OperationalStoreError } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { enqueueJobOnce, findJob, webhookJobId } from "./JobIds.ts";
import { WEBHOOK_MAX_ATTEMPTS, WebhookDeliveryPayloadSchema } from "./WebhookDeliveryWorker.ts";
import { redactWorkerReason } from "./WorkerMetrics.ts";

const WebhookDeliveryBodyJson = Schema.fromJsonString(WebhookDeliveryBody);

export class WebhookEmitError extends Schema.TaggedError<
  WebhookEmitError,
  { readonly brand: unique symbol }
>()("WebhookEmitError", { reason: Schema.String }) {}

export interface EnqueueWorkspaceWebhookEventInput {
  readonly event: ToldWebhookEvent;
  readonly eventIdentity: string;
  readonly occurredAt: DateTime.Utc;
  readonly subjectId: string;
  readonly workspaceId: WorkspaceId;
}

/**
 * Scrubs credential/token/email patterns from webhook failure strings.
 * `redactWorkerReason` already caps output at 300 chars + `...` (within the 500-char webhook budget).
 */
const sanitizeWebhookEvent = (event: ToldWebhookEvent): ToldWebhookEvent => {
  if (event.type === "ad_change.failed" && event.data.reason !== undefined) {
    return {
      ...event,
      data: {
        ...event.data,
        reason: redactWorkerReason(event.data.reason),
      },
    };
  }

  if (event.type === "post.finished") {
    return {
      ...event,
      data: {
        ...event.data,
        targets: event.data.targets.map((target) => ({
          ...target,
          failureReason:
            target.failureReason !== null ? redactWorkerReason(target.failureReason) : null,
        })),
      },
    };
  }

  if (event.type === "post.partial") {
    return {
      ...event,
      data: {
        ...event.data,
        targets: event.data.targets.map((target) => ({
          ...target,
          failureReason:
            target.failureReason !== null ? redactWorkerReason(target.failureReason) : null,
        })),
      },
    };
  }

  return event;
};

interface DeliveryEnvelopeMeta {
  readonly event_id: string;
  readonly timestamp: number;
  readonly workspaceId: WorkspaceId;
}

interface DeliveryBodyFor<T extends ToldWebhookEvent> {
  readonly data: T["data"] & { readonly workspaceId: WorkspaceId };
  readonly event_id: string;
  readonly timestamp: number;
  readonly type: T["type"];
}

const buildDeliveryBody = <T extends ToldWebhookEvent>(
  event: T,
  meta: DeliveryEnvelopeMeta,
): DeliveryBodyFor<T> => ({
  data: {
    ...event.data,
    workspaceId: meta.workspaceId,
  },
  event_id: meta.event_id,
  timestamp: meta.timestamp,
  type: event.type,
});

/** Wraps a `ToldWebhookEvent` into a typed `WebhookDeliveryBody` envelope. */
export const toWebhookDeliveryBody = (
  event: ToldWebhookEvent,
  meta: DeliveryEnvelopeMeta,
): WebhookDeliveryBody =>
  Match.value(event).pipe(
    Match.discriminatorsExhaustive("type")({
      "ad_change.approved": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "ad_change.failed": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "ad_change.proposed": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "ad_change.rejected": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "ad_change.rolled_back": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
      "ad_change.updated": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "ad_change.verified": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "analytics.synced": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "connection.connected": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
      "connection.reauth_required": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
      "connection.revoked": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "media.ready": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "post.failed": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "post.finished": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "post.partial": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "post.published": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "post.scheduled": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "post.unconfirmed": (toldEvent): WebhookDeliveryBody => buildDeliveryBody(toldEvent, meta),
      "review.batch_created": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
      "review.decision_recorded": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
      "social_account.connected": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
      "social_account.disconnected": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
      "social_account.reconnect_required": (toldEvent): WebhookDeliveryBody =>
        buildDeliveryBody(toldEvent, meta),
    }),
  );

/**
 * Enqueues deterministic `webhookDelivery` jobs for every active workspace endpoint subscribed
 * to `input.event.type`. Returns early when no endpoints match, writes no `webhook.queued.*`
 * audit row, skips already-existing job IDs, and propagates store/encoding errors so callers retry.
 */
export const enqueueWorkspaceWebhookEvent = (
  input: EnqueueWorkspaceWebhookEventInput,
): Effect.Effect<
  { readonly queued: boolean },
  OperationalStoreError | WebhookEmitError,
  OperationalStore
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const endpoints = yield* store.listActiveWebhookEndpoints(input.workspaceId, input.event.type);

    if (endpoints.length === 0) {
      return { queued: false };
    }

    const sanitizedEvent = sanitizeWebhookEvent(input.event);
    const nowMs = yield* Clock.currentTimeMillis;
    const timestampSeconds = Math.floor(DateTime.toEpochMillis(input.occurredAt) / 1000);

    const results = yield* Effect.forEach(
      endpoints,
      (endpoint) =>
        Effect.gen(function* () {
          const jobId = webhookJobId({
            endpointId: endpoint.id,
            eventType: sanitizedEvent.type,
            identity: input.eventIdentity,
            subjectId: input.subjectId,
            workspaceId: input.workspaceId,
          });

          if ((yield* findJob(store, input.workspaceId, jobId)) !== null) {
            return false;
          }

          const eventId = `evt_${endpoint.id}_${input.subjectId}_${sanitizedEvent.type}_${input.eventIdentity}`;
          const deliveryBody = toWebhookDeliveryBody(sanitizedEvent, {
            event_id: eventId,
            timestamp: timestampSeconds,
            workspaceId: input.workspaceId,
          });
          const envelopeJson = yield* Schema.encodeEffect(WebhookDeliveryBodyJson)(
            deliveryBody,
          ).pipe(
            Effect.mapError(
              (error) =>
                new WebhookEmitError({
                  reason: `Failed to encode webhook envelope for ${sanitizedEvent.type}: ${String(error)}`,
                }),
            ),
          );
          const deliveryPayloadJson = yield* Schema.encodeEffect(WebhookDeliveryPayloadSchema)({
            endpointId: endpoint.id,
            endpointUrl: endpoint.url,
            eventType: sanitizedEvent.type,
            payloadJson: envelopeJson,
            secret: "",
            workspaceId: input.workspaceId,
          }).pipe(
            Effect.mapError(
              (error) =>
                new WebhookEmitError({
                  reason: `Failed to encode webhook delivery job for ${sanitizedEvent.type}: ${String(error)}`,
                }),
            ),
          );

          yield* enqueueJobOnce(store, jobId, {
            fingerprint: null,
            kind: "webhookDelivery",
            maxAttempts: WEBHOOK_MAX_ATTEMPTS,
            payloadJson: deliveryPayloadJson,
            runAtMs: nowMs,
            targetRef: endpoint.id,
            workspaceId: input.workspaceId,
          });

          return true;
        }),
      { concurrency: 4 },
    );

    return { queued: results.some(Boolean) };
  });
