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
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { PlatformStore } from "../db/PlatformStore.ts";
import { PublicHttp, tracedByHost } from "../outbound/PublicHttp.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

export const WebhookDeliveryPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    endpointId: Schema.optionalKey(Schema.String),
    endpointUrl: Schema.String,
    eventType: Schema.String,
    payloadJson: Schema.String,
    secret: Schema.String,
    workspaceId: Schema.String,
  }),
);

/**
 * 8-step exponential backoff schedule (10s -> 15h) for transient webhook delivery errors.
 */
export const WEBHOOK_RETRY_BACKOFF_SECONDS = [
  10, 30, 120, 600, 1800, 3600, 14_400, 54_000,
] as const;

/** Initial delivery attempt plus all 8 documented backoff retries (10s -> 15h) before DLQ. */
export const WEBHOOK_MAX_ATTEMPTS = WEBHOOK_RETRY_BACKOFF_SECONDS.length + 1;

const NON_RETRYABLE_WEBHOOK_STATUSES = new Set([400, 401, 403, 404, 410, 422]);

export interface WebhookRetryDecision {
  readonly backoffMs: number | null;
  readonly quarantineToDlq: boolean;
  readonly retryable: boolean;
}

/**
 * Classifies a non-2xx webhook delivery response into either an exponential-backoff retry
 * or immediate DLQ quarantine (non-retryable 4xx statuses or exhausted retry budget).
 */
export const classifyWebhookDeliveryFailure = (
  statusCode: number | null,
  attempt: number,
  maxAttempts: number,
): WebhookRetryDecision => {
  if (statusCode !== null && NON_RETRYABLE_WEBHOOK_STATUSES.has(statusCode)) {
    return { backoffMs: null, quarantineToDlq: true, retryable: false };
  }

  if (attempt >= maxAttempts) {
    return { backoffMs: null, quarantineToDlq: true, retryable: false };
  }

  const index = Math.min(WEBHOOK_RETRY_BACKOFF_SECONDS.length - 1, Math.max(0, attempt - 1));
  const seconds = WEBHOOK_RETRY_BACKOFF_SECONDS[index] ?? 54_000;

  return { backoffMs: seconds * 1000, quarantineToDlq: false, retryable: true };
};

interface WebhookAttemptOutcome {
  readonly backoffMs: number | null;
  readonly canRetry: boolean;
  readonly deliveredAtIso: string | null;
  readonly lastError: string | null;
  readonly ok: boolean;
  readonly quarantineToDlq: boolean;
  readonly responseSummary: string;
  readonly statusCode: number;
}

const buildWebhookAttemptOutcome = (
  responseExit: Result.Result<{ readonly status: number }, Error & { readonly _tag: string }>,
  job: { readonly attempts: number; readonly maxAttempts: number },
  createdAtIso: string,
): WebhookAttemptOutcome => {
  if (Result.isSuccess(responseExit)) {
    const status = responseExit.success.status;
    const ok = status >= 200 && status < 300;
    const decision = ok
      ? { backoffMs: null, quarantineToDlq: false, retryable: false }
      : classifyWebhookDeliveryFailure(status, job.attempts, job.maxAttempts);

    return {
      backoffMs: decision.backoffMs,
      canRetry: decision.retryable,
      deliveredAtIso: ok ? createdAtIso : null,
      lastError: ok ? null : `Webhook returned HTTP ${String(status)}`,
      ok,
      quarantineToDlq: decision.quarantineToDlq,
      responseSummary: ok
        ? `${String(status)} OK — delivered`
        : `${String(status)} non-2xx response`,
      statusCode: status,
    };
  }

  const reason = String(responseExit.failure);
  const isSsrfBlocked = responseExit.failure._tag === "SsrfBlockedError";
  const decision = classifyWebhookDeliveryFailure(
    isSsrfBlocked ? 403 : null,
    job.attempts,
    job.maxAttempts,
  );

  return {
    backoffMs: decision.backoffMs,
    canRetry: decision.retryable,
    deliveredAtIso: null,
    lastError: reason,
    ok: false,
    quarantineToDlq: decision.quarantineToDlq,
    responseSummary: isSsrfBlocked
      ? `Blocked by SSRF policy: ${reason}`
      : `Network error: ${reason}`,
    statusCode: isSsrfBlocked ? 403 : 502,
  };
};

export interface WebhookDeliveryRunSummary {
  readonly delivered: number;
  readonly failed: number;
  readonly quarantined: number;
  readonly retried: number;
}

/**
 * The public id of one delivery attempt. A job's id grows with the ids it names, and the replay
 * route takes the delivery id as a path parameter, which has a length limit. A digest always fits.
 */
const webhookDeliveryId = (jobId: string, attempt: number): Effect.Effect<string> =>
  Effect.map(sha256Hex(compositeKey(jobId, String(attempt))), (digest) => `whd_${digest}`);

const persistWebhookAttempt = (input: {
  readonly attempt: number;
  readonly createdAtIso: string;
  readonly deliveredAtIso: string | null;
  readonly deliveryId: string;
  readonly endpointId: string;
  readonly endpointUrl: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly lastError: string | null;
  readonly latencyMs: number;
  readonly replayable: boolean;
  readonly responseSummary: string;
  readonly statusCode: number;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<void> => {
  // The log is where a person finds the id to replay, so it only names a delivery that is kept.
  const attemptLabel = `attempt ${String(input.attempt)}`;
  const requestSummary = `${input.eventType} to ${input.endpointId} (${
    input.replayable ? `${attemptLabel}, delivery ${input.deliveryId}` : attemptLabel
  })`;

  return Effect.all(
    [
      input.store
        .recordWebhookDelivery({
          attempt: input.attempt,
          deliveredAtIso: input.deliveredAtIso,
          endpointId: input.endpointId,
          eventId: input.eventId,
          eventType: input.eventType,
          id: input.deliveryId,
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
 * through SSRF-guarded `PublicHttp`, applies 8-step exponential backoff (10s -> 15h) on transient
 * failures, immediately quarantines non-retryable 4xx (`400/401/403/404/410/422`) and exhausted
 * deliveries into `peal_webhook_dlq`, and persists every attempt into `peal_webhook_deliveries`
 * and `peal_developer_logs`.
 */
export const runWebhookDeliveryOnce = (
  limit = 20,
): Effect.Effect<WebhookDeliveryRunSummary, never, OperationalStore | PublicHttp> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const publicHttp = yield* PublicHttp;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);

    const jobs = yield* store.claimDueJobs("webhookDelivery", limit).pipe(
      orElseWarnWorkerFailure({
        fallback: () => [],
        message: "Failed to claim due webhookDelivery jobs",
        operation: "claim_due_jobs",
        worker: "webhook-delivery",
      }),
    );

    if (jobs.length === 0) {
      return { delivered: 0, failed: 0, quarantined: 0, retried: 0 };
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
    let quarantined = 0;

    yield* Effect.forEach(
      decodedJobs,
      ({ job, payload }) =>
        Effect.gen(function* () {
          if (payload === null) {
            yield* store
              .failJob(
                job.workspaceId,
                job.id,
                "Malformed webhookDelivery payload",
                null,
                job.attempts,
              )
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
                .failJob(
                  job.workspaceId,
                  job.id,
                  "Webhook endpoint revoked or not found",
                  null,
                  job.attempts,
                )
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
                  .failJob(
                    job.workspaceId,
                    job.id,
                    "Failed to decrypt webhook endpoint secret",
                    null,
                    job.attempts,
                  )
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
            yield* store
              .failJob(job.workspaceId, job.id, "Webhook HMAC signing failed", null, job.attempts)
              .pipe(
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

          const endpointId = payload.endpointId ?? job.targetRef;
          const responseExit = yield* tracedByHost(request, publicHttp.execute(request), {
            "peal.webhook.endpoint_id": endpointId,
          }).pipe(Effect.result);
          const finishedAt = yield* Clock.currentTimeMillis;
          const latencyMs = Math.max(1, finishedAt - startedAt);
          const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(finishedAt));

          const deliveryId = yield* webhookDeliveryId(job.id, job.attempts);
          const attemptResult = buildWebhookAttemptOutcome(responseExit, job, createdAtIso);
          const nextRetryAtMs =
            attemptResult.canRetry && attemptResult.backoffMs !== null
              ? finishedAt + attemptResult.backoffMs
              : null;

          yield* Effect.all(
            [
              persistWebhookAttempt({
                attempt: job.attempts,
                createdAtIso,
                deliveredAtIso: attemptResult.deliveredAtIso,
                deliveryId,
                endpointId,
                endpointUrl: payload.endpointUrl,
                eventId: job.id,
                eventType: payload.eventType,
                lastError: attemptResult.lastError,
                latencyMs,
                replayable: attemptResult.quarantineToDlq && Option.isSome(maybePlatformStore),
                responseSummary: attemptResult.responseSummary,
                statusCode: attemptResult.statusCode,
                store,
                workspaceId: payload.workspaceId,
              }),
              attemptResult.ok
                ? store.completeJob(job.workspaceId, job.id, job.attempts).pipe(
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
                      job.workspaceId,
                      job.id,
                      attemptResult.lastError ?? "Webhook delivery failed",
                      nextRetryAtMs,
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
              attemptResult.quarantineToDlq && Option.isSome(maybePlatformStore)
                ? maybePlatformStore.value
                    .quarantineWebhookDelivery({
                      attempts: job.attempts,
                      deliveryId,
                      endpointId,
                      endpointUrl: payload.endpointUrl,
                      eventId: job.id,
                      eventType: payload.eventType,
                      lastError: attemptResult.lastError ?? "Webhook delivery failed",
                      lastStatusCode: attemptResult.statusCode,
                      payloadJson: payload.payloadJson,
                      workspaceId: payload.workspaceId,
                    })
                    .pipe(Effect.ignore)
                : Effect.void,
            ],
            { concurrency: 3, discard: true },
          );

          if (attemptResult.ok) {
            delivered += 1;
          } else if (attemptResult.canRetry) {
            retried += 1;
          } else {
            failed += 1;
            quarantined += 1;
          }
        }).pipe(
          isolateWorkerItemDefect({
            entityId: job.id,
            fallback: () => undefined,
            message: "Unexpected defect while processing webhookDelivery job",
            operation: "process_webhook_job",
            worker: "webhook-delivery",
            workspaceId: job.workspaceId,
          }),
        ),
      { concurrency: 8, discard: true },
    );

    return { delivered, failed, quarantined, retried };
  });
