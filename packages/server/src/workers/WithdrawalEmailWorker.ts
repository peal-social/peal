import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { OperationalStoreShape, ScheduledJobRecord } from "../db/OperationalStore.ts";
import { OperationalStore, OperationalStoreError } from "../db/OperationalStore.ts";
import type { WriterFencedError } from "../db/WriterFence.ts";
import { Mailer } from "../mail/Mailer.ts";
import { contractConfirmationEmailRetryJobId, withdrawalEmailRetryJobId } from "./JobIds.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnUnlessFenced,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const INITIAL_RETRY_DELAY_MS = 60_000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
const WITHDRAWAL_EMAIL_RETRY_MAX_ATTEMPTS = 12;

const WithdrawalReceiptPayloadStruct = Schema.Struct({
  consumerEmail: Schema.String,
  consumerName: Schema.String,
  idempotencyKey: Schema.String,
  kind: Schema.optional(Schema.Literal("contractWithdrawalAcknowledged")),
  planTier: Schema.String,
  referenceId: Schema.String,
  refundedAmount: Schema.optional(Schema.String),
  refundedUsd: Schema.optional(Schema.String),
  settingsUrl: Schema.String,
  subscriptionId: Schema.String,
  userId: Schema.String,
  withdrawnAtIso: Schema.String,
  workspaceName: Schema.String,
});

const ContractConfirmationPayloadStruct = Schema.Struct({
  idempotencyKey: Schema.String,
  kind: Schema.Literal("subscriptionContractConfirmed"),
  monthlyPriceUsd: Schema.String,
  planTier: Schema.String,
  recipientEmail: Schema.String,
  settingsUrl: Schema.String,
  startedAtIso: Schema.String,
  subscriptionId: Schema.String,
  workspaceName: Schema.String,
});

export const WithdrawalEmailRetryPayloadSchema = Schema.fromJsonString(
  Schema.Union([ContractConfirmationPayloadStruct, WithdrawalReceiptPayloadStruct]),
);

export type WithdrawalReceiptRetryPayload = {
  readonly consumerEmail: string;
  readonly consumerName: string;
  readonly idempotencyKey: string;
  readonly planTier: string;
  readonly referenceId: string;
  readonly refundedAmount: string;
  readonly settingsUrl: string;
  readonly subscriptionId: string;
  readonly userId: string;
  readonly withdrawnAtIso: string;
  readonly workspaceName: string;
};

export type ContractConfirmationRetryPayload = Omit<
  typeof ContractConfirmationPayloadStruct.Type,
  "kind"
>;

const WithdrawalEmailAuditMetaSchema = Schema.fromJsonString(
  Schema.Struct({
    attempt: Schema.Finite,
    consumerEmail: Schema.String,
    referenceId: Schema.String,
    subscriptionId: Schema.String,
    withdrawnAtIso: Schema.String,
  }),
);

const ContractConfirmationAuditMetaSchema = Schema.fromJsonString(
  Schema.Struct({
    attempt: Schema.Finite,
    recipientEmail: Schema.String,
    startedAtIso: Schema.String,
    subscriptionId: Schema.String,
  }),
);

/**
 * Enqueues a durable background retry job in `peal_scheduled_jobs` so statutory Art. L221-21 /
 * Art. D221-5 withdrawal acknowledgment emails survive transient provider outages.
 */
export const scheduleWithdrawalEmailRetry = (
  store: OperationalStoreShape,
  input: WithdrawalReceiptRetryPayload & {
    readonly delayMs?: number;
    readonly workspaceId: string;
  },
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const payloadJson = yield* Schema.encodeEffect(WithdrawalEmailRetryPayloadSchema)({
      consumerEmail: input.consumerEmail,
      consumerName: input.consumerName,
      idempotencyKey: input.idempotencyKey,
      kind: "contractWithdrawalAcknowledged",
      planTier: input.planTier,
      referenceId: input.referenceId,
      refundedAmount: input.refundedAmount,
      settingsUrl: input.settingsUrl,
      subscriptionId: input.subscriptionId,
      userId: input.userId,
      withdrawnAtIso: input.withdrawnAtIso,
      workspaceName: input.workspaceName,
    }).pipe(Effect.mapError((error) => new OperationalStoreError({ reason: String(error) })));

    yield* store.enqueueJob({
      fingerprint: input.idempotencyKey,
      id: withdrawalEmailRetryJobId(input.workspaceId, input.referenceId),
      kind: "withdrawalEmailRetry",
      maxAttempts: WITHDRAWAL_EMAIL_RETRY_MAX_ATTEMPTS,
      payloadJson,
      runAtMs: nowMs + (input.delayMs ?? INITIAL_RETRY_DELAY_MS),
      targetRef: input.referenceId,
      workspaceId: input.workspaceId,
    });
  });

/**
 * Enqueues a durable background retry job in `peal_scheduled_jobs` so statutory Art. L221-13
 * post-purchase contract confirmation emails survive transient provider outages.
 */
export const scheduleContractConfirmationEmailRetry = (
  store: OperationalStoreShape,
  input: ContractConfirmationRetryPayload & {
    readonly delayMs?: number;
    readonly workspaceId: string;
  },
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const payloadJson = yield* Schema.encodeEffect(WithdrawalEmailRetryPayloadSchema)({
      idempotencyKey: input.idempotencyKey,
      kind: "subscriptionContractConfirmed",
      monthlyPriceUsd: input.monthlyPriceUsd,
      planTier: input.planTier,
      recipientEmail: input.recipientEmail,
      settingsUrl: input.settingsUrl,
      startedAtIso: input.startedAtIso,
      subscriptionId: input.subscriptionId,
      workspaceName: input.workspaceName,
    }).pipe(Effect.mapError((error) => new OperationalStoreError({ reason: String(error) })));

    yield* store.enqueueJob({
      fingerprint: input.idempotencyKey,
      id: contractConfirmationEmailRetryJobId(input.workspaceId, input.subscriptionId),
      kind: "withdrawalEmailRetry",
      maxAttempts: WITHDRAWAL_EMAIL_RETRY_MAX_ATTEMPTS,
      payloadJson,
      runAtMs: nowMs + (input.delayMs ?? INITIAL_RETRY_DELAY_MS),
      targetRef: input.subscriptionId,
      workspaceId: input.workspaceId,
    });
  });

export interface WithdrawalEmailRetryRunSummary {
  readonly delivered: number;
  readonly failed: number;
  readonly retried: number;
}

const resolveRefundedAmount = (
  payload: typeof WithdrawalReceiptPayloadStruct.Type,
): string | null => {
  const candidate = payload.refundedAmount ?? payload.refundedUsd;
  if (candidate === undefined) {
    return null;
  }
  const trimmed = candidate.trim();

  return trimmed.length > 0 ? trimmed : null;
};

const sendRetryPayload = (
  mailer: Mailer["Service"],
  payload: typeof WithdrawalEmailRetryPayloadSchema.Type,
  refundedAmount: string | null,
) => {
  if (payload.kind === "subscriptionContractConfirmed") {
    return mailer.send({
      email: {
        kind: "subscriptionContractConfirmed",
        monthlyPriceUsd: payload.monthlyPriceUsd,
        planTier: payload.planTier,
        settingsUrl: payload.settingsUrl,
        startedAtIso: payload.startedAtIso,
        subscriptionId: payload.subscriptionId,
        workspaceName: payload.workspaceName,
      },
      idempotencyKey: payload.idempotencyKey,
      to: payload.recipientEmail,
    });
  }

  return mailer.send({
    email: {
      consumerEmail: payload.consumerEmail,
      consumerName: payload.consumerName,
      kind: "contractWithdrawalAcknowledged",
      planTier: payload.planTier,
      referenceId: payload.referenceId,
      refundedAmount: refundedAmount ?? "",
      settingsUrl: payload.settingsUrl,
      subscriptionId: payload.subscriptionId,
      withdrawnAtIso: payload.withdrawnAtIso,
      workspaceName: payload.workspaceName,
    },
    idempotencyKey: payload.idempotencyKey,
    to: payload.consumerEmail,
  });
};

const TerminalEmailFailureAuditMetaSchema = Schema.fromJsonString(
  Schema.Struct({
    attempt: Schema.Finite,
    error: Schema.String,
    subscriptionId: Schema.String,
    terminal: Schema.Boolean,
  }),
);

const recordRetryExhaustedAudit = (input: {
  readonly job: ScheduledJobRecord;
  readonly payload: typeof WithdrawalEmailRetryPayloadSchema.Type;
  readonly reason: string;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const isContract = input.payload.kind === "subscriptionContractConfirmed";
    const action = isContract
      ? "billing.contract_confirmation_email_failed"
      : "billing.contract_withdrawal_email_failed";
    const actorId = isContract ? "system:withdrawal-email-worker" : input.payload.userId;
    const idSuffix = isContract ? input.payload.subscriptionId : input.payload.referenceId;
    const metadataJson = yield* Schema.encodeEffect(TerminalEmailFailureAuditMetaSchema)({
      attempt: input.job.attempts,
      error: input.reason,
      subscriptionId: input.payload.subscriptionId,
      terminal: true,
    }).pipe(Effect.orElseSucceed(() => "{}"));

    yield* input.store.recordAuditEvent({
      action,
      actorId,
      actorKind: "system",
      actorLabel: "Billing Compliance Email Worker",
      category: "workspace",
      createdAtIso,
      id: `aud_mail_fail_${idSuffix}_${String(input.job.attempts)}`,
      ipAddress: "internal",
      metadataJson,
      targetId: input.job.workspaceId,
      workspaceId: input.job.workspaceId,
    });
  }).pipe(
    catchAndWarnWorkerFailure({
      entityId: input.job.id,
      message: "Failed to record terminal billing email retry failure audit event",
      operation: "record_terminal_failure_audit",
      worker: "withdrawal-email",
      workspaceId: input.job.workspaceId,
    }),
  );

const recordRetryDeliveredAudit = (input: {
  readonly job: ScheduledJobRecord;
  readonly payload: typeof WithdrawalEmailRetryPayloadSchema.Type;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    if (input.payload.kind === "subscriptionContractConfirmed") {
      const metadataJson = yield* Schema.encodeEffect(ContractConfirmationAuditMetaSchema)({
        attempt: input.job.attempts,
        recipientEmail: input.payload.recipientEmail,
        startedAtIso: input.payload.startedAtIso,
        subscriptionId: input.payload.subscriptionId,
      }).pipe(Effect.orElseSucceed(() => "{}"));

      yield* input.store.recordAuditEvent({
        action: "billing.contract_confirmation_email_delivered",
        actorId: "system:withdrawal-email-worker",
        actorKind: "system",
        actorLabel: "Billing Compliance Email Worker",
        category: "workspace",
        createdAtIso,
        id: `aud_ctr_mail_${input.payload.subscriptionId}_${String(input.job.attempts)}`,
        ipAddress: "internal",
        metadataJson,
        targetId: input.job.workspaceId,
        workspaceId: input.job.workspaceId,
      });

      return;
    }

    const metadataJson = yield* Schema.encodeEffect(WithdrawalEmailAuditMetaSchema)({
      attempt: input.job.attempts,
      consumerEmail: input.payload.consumerEmail,
      referenceId: input.payload.referenceId,
      subscriptionId: input.payload.subscriptionId,
      withdrawnAtIso: input.payload.withdrawnAtIso,
    }).pipe(Effect.orElseSucceed(() => "{}"));

    yield* input.store.recordAuditEvent({
      action: "billing.contract_withdrawal_email_delivered",
      actorId: input.payload.userId,
      actorKind: "system",
      actorLabel: "Withdrawal Email Retry Worker",
      category: "workspace",
      createdAtIso,
      id: `aud_wdr_mail_${input.payload.referenceId}_${String(input.job.attempts)}`,
      ipAddress: "internal",
      metadataJson,
      targetId: input.job.workspaceId,
      workspaceId: input.job.workspaceId,
    });
  }).pipe(
    catchAndWarnWorkerFailure({
      entityId: input.job.id,
      message: "Failed to record billing email retry delivery audit event",
      operation: "record_audit_event",
      worker: "withdrawal-email",
      workspaceId: input.job.workspaceId,
    }),
  );

/**
 * Claims due `withdrawalEmailRetry` jobs and redelivers failed statutory withdrawal
 * acknowledgment and Art. L221-13 contract confirmation emails with exponential backoff
 * and their original Resend idempotency keys.
 */
export const runWithdrawalEmailRetryOnce = (
  limit = 20,
): Effect.Effect<WithdrawalEmailRetryRunSummary, WriterFencedError, OperationalStore | Mailer> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const mailer = yield* Mailer;

    const reaped = yield* store.reapExpiredFinalAttemptJobs("withdrawalEmailRetry", { limit }).pipe(
      orElseWarnUnlessFenced({
        fallback: () => [],
        message: "Failed to reap expired withdrawalEmailRetry jobs",
        operation: "reap_expired_jobs",
        worker: "withdrawal-email",
      }),
    );

    const jobs = yield* store.claimDueJobs("withdrawalEmailRetry", { limit }).pipe(
      orElseWarnUnlessFenced({
        fallback: () => [],
        message: "Failed to claim due withdrawalEmailRetry jobs",
        operation: "claim_due_jobs",
        worker: "withdrawal-email",
      }),
    );

    let delivered = 0;
    let failed = reaped.length;
    let retried = 0;

    const runJob = (job: ScheduledJobRecord) =>
      Effect.gen(function* () {
        const decoded = yield* Schema.decodeEffect(WithdrawalEmailRetryPayloadSchema)(
          job.payloadJson,
        ).pipe(Effect.result);

        if (Result.isFailure(decoded)) {
          failed += 1;
          const reason = `Malformed withdrawalEmailRetry payload: ${String(decoded.failure)}`;
          yield* warnWorkerFailure({
            entityId: job.id,
            errorTag: "PayloadDecodeError",
            message: "Malformed withdrawalEmailRetry job payload",
            operation: "decode_payload",
            reason,
            worker: "withdrawal-email",
            workspaceId: job.workspaceId,
          });
          yield* store.failJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            reason,
            retryAtMs: null,
            expectedAttempts: job.attempts,
          });

          return;
        }

        const payload = decoded.success;
        const refundedAmount =
          payload.kind === "subscriptionContractConfirmed" ? null : resolveRefundedAmount(payload);

        if (payload.kind !== "subscriptionContractConfirmed" && refundedAmount === null) {
          failed += 1;
          const reason = "Malformed withdrawalEmailRetry payload: missing refundedAmount";
          yield* warnWorkerFailure({
            entityId: job.id,
            errorTag: "PayloadDecodeError",
            message: "Malformed withdrawalEmailRetry job payload (missing refundedAmount)",
            operation: "decode_payload",
            reason,
            worker: "withdrawal-email",
            workspaceId: job.workspaceId,
          });
          yield* store.failJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            reason,
            retryAtMs: null,
            expectedAttempts: job.attempts,
          });

          return;
        }

        const sendOutcome = yield* sendRetryPayload(mailer, payload, refundedAmount).pipe(
          Effect.result,
        );

        if (Result.isSuccess(sendOutcome)) {
          delivered += 1;
          yield* store.completeJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            expectedAttempts: job.attempts,
          });
          yield* recordRetryDeliveredAudit({ job, payload, store });

          return;
        }

        const reason = sendOutcome.failure.reason;
        yield* warnWorkerFailure({
          entityId: job.id,
          errorTag: sendOutcome.failure._tag,
          message: "Failed to redeliver statutory billing compliance email",
          operation: "send_withdrawal_email",
          reason,
          worker: "withdrawal-email",
          workspaceId: job.workspaceId,
        });

        const nowMs = yield* Clock.currentTimeMillis;
        const backoffMs = Math.min(
          INITIAL_RETRY_DELAY_MS * 2 ** Math.max(0, job.attempts - 1),
          MAX_BACKOFF_MS,
        );
        const retryAtMs = job.attempts < job.maxAttempts ? nowMs + backoffMs : null;

        if (retryAtMs !== null) {
          retried += 1;
        } else {
          failed += 1;
          yield* recordRetryExhaustedAudit({ job, payload, reason, store });
        }

        yield* store.failJob({
          workspaceId: job.workspaceId,
          jobId: job.id,
          reason,
          retryAtMs,
          expectedAttempts: job.attempts,
        });
      }).pipe(
        catchAndWarnWorkerFailure({
          entityId: job.id,
          message: "Failed to settle withdrawalEmailRetry job",
          operation: "settle_job",
          worker: "withdrawal-email",
          workspaceId: job.workspaceId,
        }),
        isolateWorkerItemDefect({
          entityId: job.id,
          fallback: () => undefined,
          message: "Unexpected defect while processing withdrawalEmailRetry job",
          operation: "process_withdrawal_email_retry_job",
          worker: "withdrawal-email",
          workspaceId: job.workspaceId,
        }),
      );

    yield* Effect.forEach(jobs, runJob, { concurrency: 4, discard: true });

    return { delivered, failed, retried };
  });
