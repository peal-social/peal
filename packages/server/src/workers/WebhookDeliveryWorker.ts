import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { signStandardWebhook } from "../adapters/Registry.ts";
import { decryptSecret } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { WebhookDeliveryPayloadSchema } from "./PostDispatchWorker.ts";

export interface WebhookDeliveryRunSummary {
  readonly delivered: number;
  readonly failed: number;
  readonly retried: number;
}

/**
 * Claims pending `webhookDelivery` jobs, delivers Standard Webhooks HMAC-SHA256 signed requests
 * through SSRF-guarded `PublicHttp`, applies 3-attempt exponential backoff, and persists every
 * delivery attempt into both `peal_webhook_deliveries` and `peal_developer_logs`.
 */
export const runWebhookDeliveryOnce = (
  limit = 20,
): Effect.Effect<WebhookDeliveryRunSummary, never, OperationalStore | PublicHttp> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const publicHttp = yield* PublicHttp;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);

    const jobs = yield* store
      .claimDueJobs("webhookDelivery", limit)
      .pipe(Effect.orElseSucceed(() => []));

    let delivered = 0;
    let retried = 0;
    let failed = 0;

    for (const job of jobs) {
      const payload = yield* Schema.decodeEffect(WebhookDeliveryPayloadSchema)(
        job.payloadJson,
      ).pipe(Effect.orElseSucceed(() => null));

      if (payload === null) {
        yield* store.failJob(job.id, "Malformed webhookDelivery payload", null).pipe(Effect.ignore);
        failed += 1;
        continue;
      }

      let signingSecret = payload.secret;
      if (signingSecret.length === 0 && payload.endpointId !== undefined) {
        const endpoints = yield* store
          .listActiveWebhookEndpoints(payload.workspaceId)
          .pipe(Effect.orElseSucceed(() => []));
        const endpoint = endpoints.find((entry) => entry.id === payload.endpointId);
        if (endpoint === undefined) {
          yield* store
            .failJob(job.id, "Webhook endpoint revoked or not found", null)
            .pipe(Effect.ignore);
          failed += 1;
          continue;
        }
        if (Option.isSome(maybeConfig)) {
          const decrypted = yield* decryptSecret(
            Redacted.value(maybeConfig.value.encryptionKey),
            endpoint.secretCiphertext,
          ).pipe(Effect.orElseSucceed(() => null));
          if (decrypted === null) {
            yield* store
              .failJob(job.id, "Failed to decrypt webhook endpoint secret", null)
              .pipe(Effect.ignore);
            failed += 1;
            continue;
          }
          signingSecret = decrypted;
        } else {
          signingSecret = endpoint.secretCiphertext;
        }
      }

      const startedAt = yield* Clock.currentTimeMillis;
      const timestampSeconds = Math.floor(startedAt / 1000);
      const signatureExit = yield* signStandardWebhook({
        body: payload.payloadJson,
        eventId: job.id,
        secret: signingSecret,
        timestampSeconds,
      }).pipe(Effect.result);

      if (Result.isFailure(signatureExit)) {
        yield* store.failJob(job.id, "Webhook HMAC signing failed", null).pipe(Effect.ignore);
        failed += 1;
        continue;
      }

      const signature = signatureExit.success;

      const request = HttpClientRequest.post(payload.endpointUrl).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.setHeader("webhook-id", job.id),
        HttpClientRequest.setHeader("webhook-timestamp", String(timestampSeconds)),
        HttpClientRequest.setHeader("webhook-signature", signature),
        HttpClientRequest.bodyText(payload.payloadJson, "application/json"),
      );

      const responseExit = yield* publicHttp.execute(request).pipe(Effect.result);
      const finishedAt = yield* Clock.currentTimeMillis;
      const latencyMs = Math.max(1, finishedAt - startedAt);
      const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(finishedAt));

      if (Result.isSuccess(responseExit)) {
        const status = responseExit.success.status;
        const ok = status >= 200 && status < 300;

        yield* store
          .recordWebhookDelivery({
            attempt: job.attempts,
            deliveredAtIso: ok ? createdAtIso : null,
            endpointId: payload.endpointId ?? job.targetRef,
            eventId: job.id,
            eventType: payload.eventType,
            id: `whd_${job.id}_${String(job.attempts)}`,
            lastError: ok ? null : `Webhook returned HTTP ${String(status)}`,
            latencyMs,
            requestSummary: `${payload.eventType} (attempt ${String(job.attempts)})`,
            responseSummary: ok
              ? `${String(status)} OK — delivered`
              : `${String(status)} non-2xx response`,
            statusCode: status,
            workspaceId: payload.workspaceId,
          })
          .pipe(Effect.ignore);

        yield* store
          .recordDeveloperLog({
            createdAtIso,
            endpoint: payload.endpointUrl,
            id: `log_wh_${job.id}_${String(job.attempts)}`,
            kind: "webhook",
            latencyMs,
            method: "POST",
            requestSummary: `${payload.eventType} (attempt ${String(job.attempts)})`,
            responseSummary: ok
              ? `${String(status)} OK — delivered`
              : `${String(status)} non-2xx response`,
            statusCode: status,
            workspaceId: payload.workspaceId,
          })
          .pipe(Effect.ignore);

        if (ok) {
          yield* store.completeJob(job.id).pipe(Effect.ignore);
          delivered += 1;
          continue;
        }

        const backoffMs = 5_000 * 6 ** Math.max(0, job.attempts - 1);
        const canRetry = job.attempts < job.maxAttempts;
        yield* store
          .failJob(
            job.id,
            `Webhook returned HTTP ${String(status)}`,
            canRetry ? finishedAt + backoffMs : null,
          )
          .pipe(Effect.ignore);

        if (canRetry) {
          retried += 1;
        } else {
          failed += 1;
        }
        continue;
      }

      const reason = String(responseExit.failure);
      const isSsrfBlocked = responseExit.failure._tag === "SsrfBlockedError";

      yield* store
        .recordWebhookDelivery({
          attempt: job.attempts,
          deliveredAtIso: null,
          endpointId: payload.endpointId ?? job.targetRef,
          eventId: job.id,
          eventType: payload.eventType,
          id: `whd_${job.id}_${String(job.attempts)}`,
          lastError: reason,
          latencyMs,
          requestSummary: `${payload.eventType} (attempt ${String(job.attempts)})`,
          responseSummary: isSsrfBlocked
            ? `Blocked by SSRF policy: ${reason}`
            : `Network error: ${reason}`,
          statusCode: isSsrfBlocked ? 403 : 502,
          workspaceId: payload.workspaceId,
        })
        .pipe(Effect.ignore);

      yield* store
        .recordDeveloperLog({
          createdAtIso,
          endpoint: payload.endpointUrl,
          id: `log_wh_${job.id}_${String(job.attempts)}`,
          kind: "webhook",
          latencyMs,
          method: "POST",
          requestSummary: `${payload.eventType} (attempt ${String(job.attempts)})`,
          responseSummary: isSsrfBlocked
            ? `Blocked by SSRF policy: ${reason}`
            : `Network error: ${reason}`,
          statusCode: isSsrfBlocked ? 403 : 502,
          workspaceId: payload.workspaceId,
        })
        .pipe(Effect.ignore);

      const canRetry = !isSsrfBlocked && job.attempts < job.maxAttempts;
      const backoffMs = 5_000 * 6 ** Math.max(0, job.attempts - 1);
      yield* store
        .failJob(job.id, reason, canRetry ? finishedAt + backoffMs : null)
        .pipe(Effect.ignore);

      if (canRetry) {
        retried += 1;
      } else {
        failed += 1;
      }
    }

    return { delivered, failed, retried };
  });
