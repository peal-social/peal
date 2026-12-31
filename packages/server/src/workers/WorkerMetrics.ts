import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Metric from "effect/Metric";
import * as Predicate from "effect/Predicate";
import type { WriterFencedError } from "../db/WriterFence.ts";
import { truncateAtWord } from "../shared/ServerHelpers.ts";

export type PealWorkerName =
  | "post-dispatch"
  | "overdue-posts"
  | "live-verification"
  | "webhook-delivery"
  | "token-health"
  | "token-health-independent"
  | "metrics-sync"
  | "metrics-sync-ads"
  | "metrics-sync-independent"
  | "erasure"
  | "user-cleanup"
  | "media-deletion"
  | "scheduled-job-prune"
  | "account-billing"
  | "account-limits"
  | "withdrawal-email";

export const workerCycleDurationMs = Metric.histogram("peal.worker.cycle_duration_ms", {
  boundaries: Metric.exponentialBoundaries({ count: 14, factor: 2, start: 5 }),
  description: "Duration of a background worker cycle in milliseconds",
});

export const workerCyclesTotal = Metric.counter("peal.worker.cycles", {
  description: "Total completed background worker cycles",
  incremental: true,
});

export const workerCycleErrorsTotal = Metric.counter("peal.worker.cycle_errors", {
  description: "Total unhandled errors or defects in background worker cycles",
  incremental: true,
});

export const workerItemsProcessedTotal = Metric.counter("peal.worker.items_processed", {
  description: "Total items processed by background workers",
  incremental: true,
});

export const workerItemsFailedTotal = Metric.counter("peal.worker.items_failed", {
  description: "Total item failures across background workers",
  incremental: true,
});

export const workerItemsRetriedTotal = Metric.counter("peal.worker.items_retried", {
  description: "Total items scheduled for retry across background workers",
  incremental: true,
});

export const workerItemsExpiredTotal = Metric.counter("peal.worker.items_expired", {
  description: "Total expired tokens or items observed by background workers",
  incremental: true,
});

export const workerOpFailuresTotal = Metric.counter("peal.worker.op_failures", {
  description: "Total non-fatal operational, adapter, mail, or store failures inside workers",
  incremental: true,
});

export const scheduledJobsPrunedTotal = Metric.counter("peal.worker.scheduled_jobs_pruned", {
  description: "Total terminal scheduled job rows pruned by retention loop",
  incremental: true,
});

export const overduePosts = Metric.gauge("peal.worker.overdue_posts", {
  description: "Scheduled posts still not sent more than 10 minutes after they were due",
});

const MAX_REDACTED_REASON_LENGTH = 300;
// Error text can quote what another server sent, so only its start is read.
const MAX_SCANNED_REASON_LENGTH = 2000;
const AUTH_SCHEME_RE = /\b(bearer|basic)\s+[A-Za-z0-9\-._~+/]+=*/giu;
const QUERY_SECRET_RE =
  /([?&](?:access_token|refresh_token|id_token|token|code|client_secret|api_key|apikey|key|secret|sig|signature)=)[^&\s"'<>]+/giu;
/** Presigned storage addresses, also when a network echoes them percent-encoded. */
const PRESIGNED_PARAM_RE =
  /(x-amz-(?:credential|security-token|signature)(?:=|%3D))[^&\s"'<>\\]+/giu;
const KEY_VALUE_SECRET_RE =
  /\b(authorization|access_token|refresh_token|client_secret|api_key|apikey|password|secret|token)\s*[:=]\s*["']?[^\s"',;}]+/giu;
const DISCORD_WEBHOOK_URL_RE =
  /https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>)]+/giu;
const KNOWN_SECRET_PREFIX_RE =
  /\b(?:peal_sk_[A-Za-z0-9_-]{8,}|peal_mcp_[A-Za-z0-9_-]{8,}|peal_dev_[A-Za-z0-9_-]{8,}|whsec_[A-Za-z0-9_-]{8,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|re_[A-Za-z0-9_-]{8,}|ph[xc]_[A-Za-z0-9_-]{8,}|xa[ap]t-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|EAA[A-Za-z0-9]{20,})\b/gu;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gu;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;

/**
 * Redacts credentials, tokens, query secrets, JWTs, and emails from worker error text
 * before writing structured log annotations.
 */
export const redactWorkerReason = (raw: string): string => {
  const bounded = truncateAtWord(raw, MAX_SCANNED_REASON_LENGTH);
  const scrubbed = bounded
    .replace(AUTH_SCHEME_RE, "$1 [redacted]")
    .replace(DISCORD_WEBHOOK_URL_RE, "[redacted-secret]")
    .replace(QUERY_SECRET_RE, "$1[redacted]")
    .replace(PRESIGNED_PARAM_RE, "$1[redacted]")
    .replace(KEY_VALUE_SECRET_RE, "$1=[redacted]")
    .replace(KNOWN_SECRET_PREFIX_RE, "[redacted-secret]")
    .replace(JWT_RE, "[redacted-jwt]")
    .replace(EMAIL_RE, "[redacted-email]");

  return scrubbed.length > MAX_REDACTED_REASON_LENGTH || bounded.length < raw.length
    ? `${scrubbed.slice(0, MAX_REDACTED_REASON_LENGTH)}...`
    : scrubbed;
};

const MAX_MEMBER_REASON_LENGTH = 2000;
const LONG_AUTH_VALUE_RE = /\b(bearer|basic)\s+[A-Za-z0-9\-._~+/]{20,}=*/giu;
/** Only a long value with a digit in it: an ordinary word after "token:" isn't a credential. */
const CREDENTIAL_VALUE_RE =
  /\b(authorization|access_token|refresh_token|client_secret|api_key|apikey|password|secret|token)(\s*[:=]\s*["']?)(?=[^\s"',;}]*\d)[^\s"',;}]{16,}/giu;

/**
 * Takes credentials out of a failure reason that members read, and leaves the sentence as the
 * network wrote it. Logs use the stricter `redactWorkerReason`.
 */
export const redactMemberReason = (raw: string): string =>
  raw
    .slice(0, MAX_MEMBER_REASON_LENGTH)
    .replace(LONG_AUTH_VALUE_RE, "$1 [redacted]")
    .replace(DISCORD_WEBHOOK_URL_RE, "[redacted-secret]")
    .replace(QUERY_SECRET_RE, "$1[redacted]")
    .replace(PRESIGNED_PARAM_RE, "$1[redacted]")
    .replace(CREDENTIAL_VALUE_RE, "$1$2[redacted]")
    .replace(KNOWN_SECRET_PREFIX_RE, "[redacted-secret]")
    .replace(JWT_RE, "[redacted-jwt]");

export interface WorkerWarningContext {
  readonly entityId?: string;
  readonly errorTag?: string;
  readonly message: string;
  readonly operation: string;
  readonly reason: string;
  readonly worker: PealWorkerName;
  readonly workspaceId?: string;
}

/**
 * Increments the low-cardinality worker operation failure counter and emits a
 * structured warning log with redacted error details and safe identifiers only.
 */
export const warnWorkerFailure = (context: WorkerWarningContext): Effect.Effect<void> =>
  Metric.update(
    Metric.withAttributes(workerOpFailuresTotal, {
      operation: context.operation,
      worker: context.worker,
    }),
    1,
  ).pipe(
    Effect.andThen(
      Effect.logWarning(context.message).pipe(
        Effect.annotateLogs({
          ...(context.entityId !== undefined ? { entityId: context.entityId } : {}),
          ...(context.errorTag !== undefined ? { errorTag: context.errorTag } : {}),
          operation: context.operation,
          reason: redactWorkerReason(context.reason),
          worker: context.worker,
          ...(context.workspaceId !== undefined ? { workspaceId: context.workspaceId } : {}),
        }),
      ),
    ),
  );

export interface TaggedErrorSummary {
  readonly errorTag: string;
  readonly reason: string;
}

interface ReasonWithTag {
  readonly _tag?: string;
  readonly message?: string;
}

export interface TaggedWorkerError {
  readonly _tag: string;
  readonly message?: string;
  readonly reason?: string | ReasonWithTag;
}

const isStringReason = (reason: TaggedWorkerError["reason"]): reason is string =>
  typeof reason === "string";

/**
 * Extracts a safe tagged-error label and redacted message string from a typed Effect error.
 */
export const formatTaggedError = (error: TaggedWorkerError): TaggedErrorSummary => {
  if (isStringReason(error.reason) && error.reason.length > 0) {
    return { errorTag: error._tag, reason: error.reason };
  }

  if (error.reason !== undefined && !isStringReason(error.reason)) {
    const nestedMessage = error.reason.message;

    return {
      errorTag: error._tag,
      reason:
        nestedMessage !== undefined && nestedMessage.length > 0
          ? nestedMessage
          : (error.reason._tag ?? error._tag),
    };
  }

  return {
    errorTag: error._tag,
    reason: error.message !== undefined && error.message.length > 0 ? error.message : error._tag,
  };
};

/**
 * Replaces silent `Effect.ignore` on non-fatal worker side-effects with a structured
 * redacted warning log and `peal.worker.op_failures` increment.
 */
export const catchAndWarnWorkerFailure =
  (input: {
    readonly entityId?: string;
    readonly message: string;
    readonly operation: string;
    readonly worker: PealWorkerName;
    readonly workspaceId?: string;
  }) =>
  <A, E extends TaggedWorkerError, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<void, never, R> =>
    effect.pipe(
      Effect.asVoid,
      Effect.catch((error) => {
        const formatted = formatTaggedError(error);

        return warnWorkerFailure({
          ...(input.entityId !== undefined ? { entityId: input.entityId } : {}),
          errorTag: formatted.errorTag,
          message: input.message,
          operation: input.operation,
          reason: formatted.reason,
          worker: input.worker,
          ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
        });
      }),
    );

interface WorkerFallbackContext<Fallback> {
  readonly entityId?: string;
  readonly fallback: () => Fallback;
  readonly message: string;
  readonly operation: string;
  readonly worker: PealWorkerName;
  readonly workspaceId?: string;
}

const warnAndFallback = <Fallback>(
  input: WorkerFallbackContext<Fallback>,
  { errorTag, reason }: { readonly errorTag: string; readonly reason: string },
): Effect.Effect<Fallback> =>
  warnWorkerFailure({
    ...(input.entityId !== undefined ? { entityId: input.entityId } : {}),
    errorTag,
    message: input.message,
    operation: input.operation,
    reason,
    worker: input.worker,
    ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
  }).pipe(Effect.andThen(Effect.sync(input.fallback)));

/**
 * Isolates unexpected defects per batch item inside concurrent worker `Effect.forEach` loops
 * so one tenant's defect never interrupts sibling jobs, while still propagating typed failures and
 * pure external fiber interruption (graceful shutdown).
 */
export const isolateWorkerItemDefect =
  <Fallback = void>(input: WorkerFallbackContext<Fallback>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | Fallback, E, R> =>
    Effect.exit(effect).pipe(
      Effect.flatMap((exit): Effect.Effect<A | Fallback, E> => {
        if (Exit.isSuccess(exit)) {
          return Effect.succeed(exit.value);
        }

        if (Cause.hasInterruptsOnly(exit.cause) || Cause.hasFails(exit.cause)) {
          return Effect.failCause(exit.cause);
        }

        return warnAndFallback(input, {
          errorTag: "WorkerDefect",
          reason: Cause.pretty(exit.cause),
        });
      }),
    );

const isOwnFailure = <E extends TaggedWorkerError>(error: E | WriterFencedError): error is E =>
  !Predicate.isTagged(error, "WriterFencedError");

/**
 * As `orElseWarnWorkerFailure`, but another server's claim on the database still ends the worker:
 * it isn't a failure of this one.
 */
export const orElseWarnUnlessFenced =
  <Fallback>(input: WorkerFallbackContext<Fallback>) =>
  <A, E extends TaggedWorkerError, R>(
    effect: Effect.Effect<A, E | WriterFencedError, R>,
  ): Effect.Effect<A | Fallback, WriterFencedError, R> =>
    effect.pipe(
      Effect.catchIf(isOwnFailure<E>, (error) => warnAndFallback(input, formatTaggedError(error))),
    );

/**
 * Replaces silent `Effect.orElseSucceed(fallback)` on non-fatal worker reads with a
 * structured redacted warning log, `peal.worker.op_failures` increment, and safe fallback.
 */
export const orElseWarnWorkerFailure =
  <Fallback>(input: WorkerFallbackContext<Fallback>) =>
  <A, E extends TaggedWorkerError, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A | Fallback, never, R> =>
    effect.pipe(
      Effect.catch((error) => {
        const formatted = formatTaggedError(error);

        return warnAndFallback(input, { errorTag: formatted.errorTag, reason: formatted.reason });
      }),
    );
