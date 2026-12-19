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
import {
  catchAndWarnWorkerFailure,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const MAX_WEBHOOK_BACKOFF_MS = 15 * 60 * 1000;

const computeWebhookBackoffMs = (attempts: number): number =>
  Math.min(5_000 * 6 ** Math.max(0, attempts - 1), MAX_WEBHOOK_BACKOFF_MS);

export interface WebhookDeliveryRunSummary {
  readonly delivered: number;
  readonly failed: number;
  readonly retried: number;
}

const persistWebhookAttempt = (input: {
  readonly attempt: number;
  readonly createdAtIso: string;
  readonly deliveredAtIso: string | null;
  readonly endpointId: string;
  readonly endpointUrl: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly lastError: string | null;
  readonly latencyMs: number;
  readonly responseSummary: string;
  readonly statusCode: number;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<void> => {
  const requestSummary = `${input.eventType} (attempt ${String(input.attempt)})`;

  return Effect.all(
    [
      input.store
        .recordWebhookDelivery({
          attempt: input.attempt,
          deliveredAtIso: input.deliveredAtIso,
          endpointId: input.endpointId,
          eventId: input.eventId,
          eventType: input.eventType,
          id: `whd_${input.eventId}_${String(input.attempt)}`,
          lastError: input.lastError,
          latencyMs: input.latencyMs,
          requestSummary,
          responseSummary: input.responseSummary,
          statusCode: input.statusCode,
          workspaceId: input.workspaceId,
        })
        .pipe(
          catchAndWarnWorkerFailure({
            entityId: input.eventId,
            message: "Failed to persist webhook delivery attempt",
            operation: "record_webhook_delivery",
            worker: "webhook-delivery",
            workspaceId: input.workspaceId,
          }),
        ),
      input.store
        .recordDeveloperLog({
          createdAtIso: input.createdAtIso,
          endpoint: input.endpointUrl,
          id: `log_wh_${input.eventId}_${String(input.attempt)}`,
          kind: "webhook",
          latencyMs: input.latencyMs,
          method: "POST",
          requestSummary,
          responseSummary: input.responseSummary,
          statusCode: input.statusCode,
          workspaceId: input.workspaceId,
        })
        .pipe(
          catchAndWarnWorkerFailure({
            entityId: input.eventId,
            message: "Failed to persist webhook developer log entry",
            operation: "record_developer_log",
            worker: "webhook-delivery",
            workspaceId: input.workspaceId,
          }),
        ),
    ],
    { concurrency: 2, discard: true },
  );
};

/**
 * Claims pending `webhookDelivery` jobs, delivers Standard Webhooks HMAC-SHA256 signed requests
 * through SSRF-guarded `PublicHttp`, applies capped exponential backoff, and persists every
 * delivery attempt into both `peal_webhook_deliveries` and `peal_developer_logs`.
 */
export const runWebhookDeliveryOnce = (
  limit = 20,
): Effect.Effect<WebhookDeliveryRunSummary, never, OperationalStore | PublicHttp> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const publicHttp = yield* PublicHttp;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);

    const jobs = yield* store.claimDueJobs("webhookDelivery", limit).pipe(
      orElseWarnWorkerFailure({
        fallback: () => [],
        message: "Failed to claim due webhookDelivery jobs",
        operation: "claim_due_jobs",
        worker: "webhook-delivery",
      }),
    );

    if (jobs.length === 0) {
      return { delivered: 0, failed: 0, retried: 0 };
    }

    // Decode payloads once and pre-fetch active webhook endpoints per unique workspace in parallel.
    const decodedJobs = yield* Effect.forEach(
      jobs,
      (job) =>
        Schema.decodeEffect(WebhookDeliveryPayloadSchema)(job.payloadJson).pipe(
          orElseWarnWorkerFailure({
            entityId: job.id,
            fallback: () => null,
            message: "Failed to decode webhookDelivery job payload",
            operation: "decode_job_payload",
            worker: "webhook-delivery",
            workspaceId: job.workspaceId,
          }),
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
            orElseWarnWorkerFailure({
              fallback: () => [],
              message: "Failed to list active webhook endpoints during delivery",
              operation: "list_webhook_endpoints",
              worker: "webhook-delivery",
              workspaceId,
            }),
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
              .failJob(job.id, "Malformed webhookDelivery payload", null, job.attempts)
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: job.id,
                  message: "Failed to mark malformed webhookDelivery job as failed",
                  operation: "fail_job",
                  worker: "webhook-delivery",
                  workspaceId: job.workspaceId,
                }),
              );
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
                .failJob(job.id, "Webhook endpoint revoked or not found", null, job.attempts)
                .pipe(
                  catchAndWarnWorkerFailure({
                    entityId: job.id,
                    message: "Failed to mark revoked webhookDelivery job as failed",
                    operation: "fail_job",
                    worker: "webhook-delivery",
                    workspaceId: payload.workspaceId,
                  }),
                );
              failed += 1;

              return;
            }
            if (Option.isSome(maybeConfig)) {
              const decrypted = yield* decryptSecret(
                Redacted.value(maybeConfig.value.encryptionKey),
                secretCiphertext,
              ).pipe(
                orElseWarnWorkerFailure({
                  entityId: payload.endpointId,
                  fallback: () => null,
                  message: "Failed to decrypt webhook endpoint signing secret",
                  operation: "decrypt_webhook_secret",
                  worker: "webhook-delivery",
                  workspaceId: payload.workspaceId,
                }),
              );
              if (decrypted === null) {
                yield* store
                  .failJob(job.id, "Failed to decrypt webhook endpoint secret", null, job.attempts)
                  .pipe(
                    catchAndWarnWorkerFailure({
                      entityId: job.id,
                      message: "Failed to mark webhookDelivery job failed after decrypt error",
                      operation: "fail_job",
                      worker: "webhook-delivery",
                      workspaceId: payload.workspaceId,
                    }),
                  );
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
            yield* warnWorkerFailure({
              entityId: job.id,
              message: "Webhook HMAC signing failed",
              operation: "sign_webhook",
              reason: String(signatureExit.failure),
              worker: "webhook-delivery",
              workspaceId: payload.workspaceId,
            });
            yield* store.failJob(job.id, "Webhook HMAC signing failed", null, job.attempts).pipe(
              catchAndWarnWorkerFailure({
                entityId: job.id,
                message: "Failed to mark webhookDelivery job failed after signing error",
                operation: "fail_job",
                worker: "webhook-delivery",
                workspaceId: payload.workspaceId,
              }),
            );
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
          const backoffMs = computeWebhookBackoffMs(job.attempts);

          const attemptResult = Result.isSuccess(responseExit)
            ? (() => {
                const status = responseExit.success.status;
                const ok = status >= 200 && status < 300;
                const canRetry = !ok && job.attempts < job.maxAttempts;
                const errorText = ok ? null : `Webhook returned HTTP ${String(status)}`;

                return {
                  canRetry,
                  deliveredAtIso: ok ? createdAtIso : null,
                  lastError: errorText,
                  ok,
                  responseSummary: ok
                    ? `${String(status)} OK — delivered`
                    : `${String(status)} non-2xx response`,
                  statusCode: status,
                };
              })()
            : (() => {
                const reason = String(responseExit.failure);
                const isSsrfBlocked = responseExit.failure._tag === "SsrfBlockedError";

                return {
                  canRetry: !isSsrfBlocked && job.attempts < job.maxAttempts,
                  deliveredAtIso: null,
                  lastError: reason,
                  ok: false,
                  responseSummary: isSsrfBlocked
                    ? `Blocked by SSRF policy: ${reason}`
                    : `Network error: ${reason}`,
                  statusCode: isSsrfBlocked ? 403 : 502,
                };
              })();

          yield* Effect.all(
            [
              persistWebhookAttempt({
                attempt: job.attempts,
                createdAtIso,
                deliveredAtIso: attemptResult.deliveredAtIso,
                endpointId: payload.endpointId ?? job.targetRef,
                endpointUrl: payload.endpointUrl,
                eventId: job.id,
                eventType: payload.eventType,
                lastError: attemptResult.lastError,
                latencyMs,
                responseSummary: attemptResult.responseSummary,
                statusCode: attemptResult.statusCode,
                store,
                workspaceId: payload.workspaceId,
              }),
              attemptResult.ok
                ? store.completeJob(job.id, job.attempts).pipe(
                    catchAndWarnWorkerFailure({
                      entityId: job.id,
                      message: "Failed to complete delivered webhookDelivery job",
                      operation: "complete_job",
                      worker: "webhook-delivery",
                      workspaceId: payload.workspaceId,
                    }),
                  )
                : store
                    .failJob(
                      job.id,
                      attemptResult.lastError ?? "Webhook delivery failed",
                      attemptResult.canRetry ? finishedAt + backoffMs : null,
                      job.attempts,
                    )
                    .pipe(
                      catchAndWarnWorkerFailure({
                        entityId: job.id,
                        message: "Failed to update failed webhookDelivery job state",
                        operation: "fail_job",
                        worker: "webhook-delivery",
                        workspaceId: payload.workspaceId,
                      }),
                    ),
            ],
            { concurrency: 2, discard: true },
          );

          if (attemptResult.ok) {
            delivered += 1;
          } else if (attemptResult.canRetry) {
            retried += 1;
          } else {
            failed += 1;
          }
        }),
      { concurrency: 8, discard: true },
    );

    return { delivered, failed, retried };
  });
