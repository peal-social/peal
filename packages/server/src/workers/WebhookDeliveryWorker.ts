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

    if (jobs.length === 0) {
      return { delivered: 0, failed: 0, retried: 0 };
    }

    // Decode payloads once and pre-fetch active webhook endpoints per unique workspace in parallel.
    const decodedJobs = yield* Effect.forEach(
      jobs,
      (job) =>
        Schema.decodeEffect(WebhookDeliveryPayloadSchema)(job.payloadJson).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((payload) => ({ job, payload })),
        ),
      { concurrency: "unbounded" },
    );

    const workspacesNeedingEndpoints = new Set<string>();
    for (const item of decodedJobs) {
      if (
        item.payload !== null &&
        item.payload.secret.length === 0 &&
        item.payload.endpointId !== undefined
      ) {
        workspacesNeedingEndpoints.add(item.payload.workspaceId);
      }
    }

    const endpointSecretByWorkspace = new Map<string, Map<string, string>>();
    if (workspacesNeedingEndpoints.size > 0) {
      const fetched = yield* Effect.forEach(
        [...workspacesNeedingEndpoints],
        (workspaceId) =>
          store.listActiveWebhookEndpoints(workspaceId).pipe(
            Effect.orElseSucceed(() => []),
            Effect.map((endpoints) => [workspaceId, endpoints] as const),
          ),
        { concurrency: 4 },
      );

      for (const [workspaceId, endpoints] of fetched) {
        const byId = new Map<string, string>();
        for (const ep of endpoints) {
          byId.set(ep.id, ep.secretCiphertext);
        }
        endpointSecretByWorkspace.set(workspaceId, byId);
      }
    }

    let delivered = 0;
    let retried = 0;
    let failed = 0;

    yield* Effect.forEach(
      decodedJobs,
      ({ job, payload }) =>
        Effect.gen(function* () {
          if (payload === null) {
            yield* store
              .failJob(job.id, "Malformed webhookDelivery payload", null)
              .pipe(Effect.ignore);
            failed += 1;
            return;
          }

          let signingSecret = payload.secret;
          if (signingSecret.length === 0 && payload.endpointId !== undefined) {
            const secretCiphertext = endpointSecretByWorkspace
              .get(payload.workspaceId)
              ?.get(payload.endpointId);
            if (secretCiphertext === undefined) {
              yield* store
                .failJob(job.id, "Webhook endpoint revoked or not found", null)
                .pipe(Effect.ignore);
              failed += 1;
              return;
            }
            if (Option.isSome(maybeConfig)) {
              const decrypted = yield* decryptSecret(
                Redacted.value(maybeConfig.value.encryptionKey),
                secretCiphertext,
              ).pipe(Effect.orElseSucceed(() => null));
              if (decrypted === null) {
                yield* store
                  .failJob(job.id, "Failed to decrypt webhook endpoint secret", null)
                  .pipe(Effect.ignore);
                failed += 1;
                return;
              }
              signingSecret = decrypted;
            } else {
              signingSecret = secretCiphertext;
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
            return;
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
            const backoffMs = 5_000 * 6 ** Math.max(0, job.attempts - 1);
            const canRetry = job.attempts < job.maxAttempts;

            yield* Effect.all(
              [
                store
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
                  .pipe(Effect.ignore),
                store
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
                  .pipe(Effect.ignore),
                ok
                  ? store.completeJob(job.id).pipe(Effect.ignore)
                  : store
                      .failJob(
                        job.id,
                        `Webhook returned HTTP ${String(status)}`,
                        canRetry ? finishedAt + backoffMs : null,
                      )
                      .pipe(Effect.ignore),
              ],
              { concurrency: 3, discard: true },
            );

            if (ok) {
              delivered += 1;
            } else if (canRetry) {
              retried += 1;
            } else {
              failed += 1;
            }
            return;
          }

          const reason = String(responseExit.failure);
          const isSsrfBlocked = responseExit.failure._tag === "SsrfBlockedError";
          const canRetry = !isSsrfBlocked && job.attempts < job.maxAttempts;
          const backoffMs = 5_000 * 6 ** Math.max(0, job.attempts - 1);

          yield* Effect.all(
            [
              store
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
                .pipe(Effect.ignore),
              store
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
                .pipe(Effect.ignore),
              store
                .failJob(job.id, reason, canRetry ? finishedAt + backoffMs : null)
                .pipe(Effect.ignore),
            ],
            { concurrency: 3, discard: true },
          );

          if (canRetry) {
            retried += 1;
          } else {
            failed += 1;
          }
        }),
      { concurrency: 8, discard: true },
    );

    return { delivered, failed, retried };
  });
