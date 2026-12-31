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
import { redactUrlsInText } from "../db/DeveloperLogRedaction.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import type { JobShare, ScheduledJobRecord } from "../db/OperationalStoreTypes.ts";
import { DEFAULT_JOB_LEASE_MS, UNLIMITED_JOB_SHARE } from "../db/OperationalStoreTypes.ts";
import { PlatformStore } from "../db/PlatformStore.ts";
import type { WriterFencedError } from "../db/WriterFence.ts";
import { PublicHttp, tracedByHost } from "../outbound/PublicHttp.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { redactTelemetryText } from "../telemetry/Observability.ts";
import { runInSlots } from "./JobSlots.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnUnlessFenced,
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
  { attempt, maxAttempts }: { readonly attempt: number; readonly maxAttempts: number },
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

type WebhookResponse = Result.Result<
  { readonly status: number },
  Error & { readonly _tag: string }
>;

const sanitizeWebhookFailureText = (text: string): string =>
  redactTelemetryText(redactUrlsInText(text));

const buildWebhookAttemptOutcome = (
  responseExit: WebhookResponse,
  job: { readonly attempts: number; readonly maxAttempts: number },
  createdAtIso: string,
): WebhookAttemptOutcome => {
  if (Result.isSuccess(responseExit)) {
    const status = responseExit.success.status;
    const ok = status >= 200 && status < 300;
    const decision = ok
      ? { backoffMs: null, quarantineToDlq: false, retryable: false }
      : classifyWebhookDeliveryFailure(status, {
          attempt: job.attempts,
          maxAttempts: job.maxAttempts,
        });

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

  const reason = sanitizeWebhookFailureText(String(responseExit.failure));
  const isSsrfBlocked = responseExit.failure._tag === "SsrfBlockedError";
  const decision = classifyWebhookDeliveryFailure(isSsrfBlocked ? 403 : null, {
    attempt: job.attempts,
    maxAttempts: job.maxAttempts,
  });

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

/** How many deliveries are under way at the same time, and how many of them for one workspace. */
const WEBHOOK_SLOTS = 32;
const WEBHOOK_JOB_SHARE: JobShare = { ...UNLIMITED_JOB_SHARE, perWorkspace: 4 };

const UNREADABLE_ENDPOINT_REASON = "Peal couldn't read this endpoint's signing secret";

/** An attempt that couldn't be sent, which waits like one the endpoint didn't answer. */
const buildUnsentOutcome = (job: {
  readonly attempts: number;
  readonly maxAttempts: number;
}): WebhookAttemptOutcome => {
  const { backoffMs, quarantineToDlq, retryable } = classifyWebhookDeliveryFailure(null, {
    attempt: job.attempts,
    maxAttempts: job.maxAttempts,
  });

  return {
    backoffMs,
    canRetry: retryable,
    deliveredAtIso: null,
    lastError: UNREADABLE_ENDPOINT_REASON,
    ok: false,
    quarantineToDlq,
    responseSummary: `Not sent: ${UNREADABLE_ENDPOINT_REASON}`,
    statusCode: 503,
  };
};

type SigningSecret =
  /** The endpoint was read and isn't there any more, so nobody waits for the delivery. */
  | { readonly _tag: "Gone" }
  | { readonly _tag: "Found"; readonly secret: string }
  | { readonly _tag: "Unreadable" };

const loadSigningSecret = (
  payload: typeof WebhookDeliveryPayloadSchema.Type,
): Effect.Effect<SigningSecret, never, OperationalStore> =>
  Effect.gen(function* () {
    const { endpointId, secret, workspaceId } = payload;
    if (secret.length > 0 || endpointId === undefined) {
      return { _tag: "Found", secret };
    }

    const store = yield* OperationalStore;
    const endpoints = yield* store.listActiveWebhookEndpoints(workspaceId).pipe(
      orElseWarnWorkerFailure({
        entityId: endpointId,
        fallback: () => null,
        message: "Failed to list active webhook endpoints during delivery",
        operation: "list_webhook_endpoints",
        worker: "webhook-delivery",
        workspaceId,
      }),
    );
    if (endpoints === null) {
      return { _tag: "Unreadable" };
    }
    const ciphertext = endpoints.find(({ id }) => id === endpointId)?.secretCiphertext;
    if (ciphertext === undefined) {
      return { _tag: "Gone" };
    }

    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    if (Option.isNone(maybeConfig)) {
      return { _tag: "Found", secret: ciphertext };
    }

    return yield* decryptSecret(Redacted.value(maybeConfig.value.encryptionKey), ciphertext).pipe(
      Effect.map((decrypted): SigningSecret => ({ _tag: "Found", secret: decrypted })),
      orElseWarnWorkerFailure({
        entityId: endpointId,
        fallback: (): SigningSecret => ({ _tag: "Unreadable" }),
        message: "Failed to decrypt webhook endpoint signing secret",
        operation: "decrypt_webhook_secret",
        worker: "webhook-delivery",
        workspaceId,
      }),
    );
  });

/** Ends the job of a delivered webhook, or of one that is given up. Another one gets its next time. */
const settleWebhookJob = (input: {
  readonly attemptResult: WebhookAttemptOutcome;
  readonly finishedAt: number;
  readonly job: ScheduledJobRecord;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<void> => {
  const { attemptResult, finishedAt, job, store } = input;
  if (attemptResult.ok) {
    return store
      .completeJob({ workspaceId: job.workspaceId, jobId: job.id, expectedAttempts: job.attempts })
      .pipe(
        catchAndWarnWorkerFailure({
          entityId: job.id,
          message: "Failed to complete delivered webhookDelivery job",
          operation: "complete_job",
          worker: "webhook-delivery",
          workspaceId: job.workspaceId,
        }),
      );
  }

  const nextRetryAtMs =
    attemptResult.canRetry && attemptResult.backoffMs !== null
      ? finishedAt + attemptResult.backoffMs
      : null;

  return store
    .failJob({
      workspaceId: job.workspaceId,
      jobId: job.id,
      reason: attemptResult.lastError ?? "Webhook delivery failed",
      retryAtMs: nextRetryAtMs,
      expectedAttempts: job.attempts,
    })
    .pipe(
      catchAndWarnWorkerFailure({
        entityId: job.id,
        message: "Failed to update failed webhookDelivery job state",
        operation: "fail_job",
        worker: "webhook-delivery",
        workspaceId: job.workspaceId,
      }),
    );
};

/** Signs and sends one attempt. `null` means that it couldn't be signed, so nothing was sent. */
const sendSignedWebhook = (input: {
  readonly endpointId: string;
  readonly job: ScheduledJobRecord;
  readonly payload: typeof WebhookDeliveryPayloadSchema.Type;
  readonly publicHttp: PublicHttp["Service"];
  readonly secret: string;
}): Effect.Effect<WebhookResponse | null> =>
  Effect.gen(function* () {
    const { job, payload } = input;
    const nowMs = yield* Clock.currentTimeMillis;
    const timestampSeconds = Math.floor(nowMs / 1000);
    const signature = yield* signStandardWebhook({
      body: payload.payloadJson,
      eventId: job.id,
      secret: input.secret,
      timestampSeconds,
    }).pipe(Effect.result);

    if (Result.isFailure(signature)) {
      yield* warnWorkerFailure({
        entityId: job.id,
        message: "Webhook HMAC signing failed",
        operation: "sign_webhook",
        reason: String(signature.failure),
        worker: "webhook-delivery",
        workspaceId: payload.workspaceId,
      });

      return null;
    }

    const request = HttpClientRequest.post(payload.endpointUrl).pipe(
      HttpClientRequest.setHeader("content-type", "application/json"),
      HttpClientRequest.setHeader("webhook-id", job.id),
      HttpClientRequest.setHeader("webhook-timestamp", String(timestampSeconds)),
      HttpClientRequest.setHeader("webhook-signature", signature.success),
      HttpClientRequest.bodyText(payload.payloadJson, "application/json"),
    );

    return yield* tracedByHost(request, input.publicHttp.execute(request), {
      "peal.webhook.endpoint_id": input.endpointId,
    }).pipe(Effect.result);
  });

/**
 * Claims pending `webhookDelivery` jobs, delivers Standard Webhooks HMAC-SHA256 signed requests
 * through SSRF-guarded `PublicHttp`, applies 8-step exponential backoff (10s -> 15h) on transient
 * failures, immediately quarantines non-retryable 4xx (`400/401/403/404/410/422`) and exhausted
 * deliveries into `peal_webhook_dlq`, and persists every attempt into `peal_webhook_deliveries`
 * and `peal_developer_logs`.
 *
 * Ends when nothing is due and nothing is running. Until then, a free slot takes the next due job,
 * so endpoints that answer slowly don't hold back the others.
 */
export const runWebhookDeliveryOnce = (
  slots = WEBHOOK_SLOTS,
): Effect.Effect<WebhookDeliveryRunSummary, WriterFencedError, OperationalStore | PublicHttp> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const publicHttp = yield* PublicHttp;
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);

    let delivered = 0;
    let retried = 0;
    let failed = 0;
    let quarantined = 0;

    yield* runInSlots({
      claim: (limit) =>
        store
          .claimDueJobs("webhookDelivery", {
            limit,
            leaseMs: DEFAULT_JOB_LEASE_MS,
            share: WEBHOOK_JOB_SHARE,
          })
          .pipe(
            orElseWarnUnlessFenced({
              fallback: () => [],
              message: "Failed to claim due webhookDelivery jobs",
              operation: "claim_due_jobs",
              worker: "webhook-delivery",
            }),
          ),
      run: (job) =>
        Effect.gen(function* () {
          const endJob = (reason: string) =>
            store
              .failJob({
                workspaceId: job.workspaceId,
                jobId: job.id,
                reason,
                retryAtMs: null,
                expectedAttempts: job.attempts,
              })
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: job.id,
                  message: `Failed to end a webhookDelivery job: ${reason}`,
                  operation: "fail_job",
                  worker: "webhook-delivery",
                  workspaceId: job.workspaceId,
                }),
                Effect.andThen(
                  Effect.sync(() => {
                    failed += 1;
                  }),
                ),
              );
          const payload = yield* Schema.decodeEffect(WebhookDeliveryPayloadSchema)(
            job.payloadJson,
          ).pipe(
            orElseWarnWorkerFailure({
              entityId: job.id,
              fallback: () => null,
              message: "Failed to decode webhookDelivery job payload",
              operation: "decode_job_payload",
              worker: "webhook-delivery",
              workspaceId: job.workspaceId,
            }),
          );
          if (payload === null) {
            return yield* endJob("Malformed webhookDelivery payload");
          }

          const signing = yield* loadSigningSecret(payload);
          if (signing._tag === "Gone") {
            return yield* endJob("Webhook endpoint revoked or not found");
          }

          const startedAt = yield* Clock.currentTimeMillis;
          const endpointId = payload.endpointId ?? job.targetRef;
          let responseExit: WebhookResponse | null = null;
          if (signing._tag === "Found") {
            responseExit = yield* sendSignedWebhook({
              endpointId,
              job,
              payload,
              publicHttp,
              secret: signing.secret,
            });
            if (responseExit === null) {
              return yield* endJob("Webhook HMAC signing failed");
            }
          }
          const finishedAt = yield* Clock.currentTimeMillis;
          const latencyMs = Math.max(1, finishedAt - startedAt);
          const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(finishedAt));

          const deliveryId = yield* webhookDeliveryId(job.id, job.attempts);
          const attemptResult =
            responseExit === null
              ? buildUnsentOutcome(job)
              : buildWebhookAttemptOutcome(responseExit, job, createdAtIso);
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
              settleWebhookJob({ attemptResult, finishedAt, job, store }),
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
      kind: "webhookDelivery",
      slots,
      worker: "webhook-delivery",
    });

    return { delivered, failed, quarantined, retried };
  });
