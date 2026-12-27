import * as TimingSafeEqualNode from "@distilled.cloud/core/timing-safe-equal-node";
import * as Resend from "@distilled.cloud/resend";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config/ServerConfig.ts";

export const resendWebhookEventsCounter = Metric.counter("peal.mail.webhook_events", {
  description: "Total verified Resend webhook events received by event type",
  incremental: true,
});

export const resendWebhookErrorsCounter = Metric.counter("peal.mail.webhook_errors", {
  description: "Total Resend webhook verification and payload errors by stage and HTTP status",
  incremental: true,
});

export class ResendWebhookError extends Schema.TaggedError<
  ResendWebhookError,
  { readonly brand: unique symbol }
>()("ResendWebhookError", {
  reason: Schema.String,
  status: Schema.Finite,
}) {}

const KNOWN_EVENT_TYPES = new Set([
  "email.bounced",
  "email.clicked",
  "email.complained",
  "email.delivered",
  "email.delivery_delayed",
  "email.failed",
  "email.opened",
  "email.received",
  "email.scheduled",
  "email.sent",
  "email.suppressed",
]);

const ALERT_EVENT_TYPES = new Set([
  "email.bounced",
  "email.complained",
  "email.delivery_delayed",
  "email.failed",
]);

const SAFE_BOUNCE_TYPES = new Set(["Permanent", "Transient", "Undetermined"]);

const SAFE_BOUNCE_SUBTYPES = new Set([
  "AttachmentRejected",
  "ContentRejected",
  "General",
  "MailboxFull",
  "MessageTooLarge",
  "NoEmail",
  "Undetermined",
]);

const SAFE_FAILURE_REASON_RE = /^[a-z0-9_.-]{1,64}$/iu;

const AlertDataSchema = Schema.Struct({
  bounce: Schema.optional(
    Schema.Struct({
      subType: Schema.optional(Schema.String),
      type: Schema.optional(Schema.String),
    }),
  ),
  email_id: Schema.optional(Schema.String),
  failed: Schema.optional(
    Schema.Struct({
      reason: Schema.optional(Schema.String),
    }),
  ),
});

const decodeAlertDataOption = Schema.decodeUnknownOption(AlertDataSchema);

const normalizeEventType = (rawType: string): string =>
  KNOWN_EVENT_TYPES.has(rawType) ? rawType : "other";

const redactEmailId = (rawId: string | undefined): string => {
  if (rawId === undefined) {
    return "unknown";
  }

  const trimmed = rawId.trim();
  if (trimmed.length === 0 || trimmed.includes("@")) {
    return "[redacted]";
  }

  if (trimmed.length <= 8) {
    return "***";
  }

  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
};

const failResendWebhook = (
  status: number,
  stage: "config" | "payload" | "signature",
  reason: string,
): Effect.Effect<never, ResendWebhookError> =>
  Metric.update(
    resendWebhookErrorsCounter.pipe(
      Metric.withAttributes({
        stage,
        status_code: String(status),
      }),
    ),
    1,
  ).pipe(
    Effect.andThen(
      Effect.logWarning("Resend webhook rejected").pipe(
        Effect.annotateLogs({
          stage,
          status_code: status,
        }),
      ),
    ),
    Effect.andThen(Effect.fail(new ResendWebhookError({ reason, status }))),
  );

export interface ResendWebhookOutcome {
  readonly eventType: string;
  readonly handled: boolean;
}

/**
 * Verifies a Standard Webhooks (Svix) Resend webhook delivery via `@distilled.cloud/resend`
 * (`Resend.Webhooks.constructEvent`), fails closed (`503` when `RESEND_WEBHOOK_SECRET` is unset,
 * `400` on invalid signature or malformed JSON), records low-cardinality metrics, and logs
 * strictly redacted metadata (never recipient emails, subjects, diagnostics, or bodies).
 */
export const processResendWebhook = (input: {
  readonly headers: Resend.Webhooks.WebhookHeaderSource;
  readonly rawBody: string;
}): Effect.Effect<ResendWebhookOutcome, ResendWebhookError, ServerConfig> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;

    if (Option.isNone(config.resendWebhookSecret)) {
      return yield* failResendWebhook(
        503,
        "config",
        "RESEND_WEBHOOK_SECRET is not configured on this server",
      );
    }

    const event = yield* Resend.Webhooks.constructEvent({
      headers: input.headers,
      payload: input.rawBody,
      secret: config.resendWebhookSecret.value,
    }).pipe(
      Effect.provide(TimingSafeEqualNode.layer),
      Effect.catchTags({
        ResendWebhookPayloadParseError: (error) => failResendWebhook(400, "payload", error.message),
        ResendWebhookSignatureError: (error) => failResendWebhook(400, "signature", error.message),
      }),
    );

    const safeEventType = normalizeEventType(event.type);

    yield* Metric.update(
      resendWebhookEventsCounter.pipe(
        Metric.withAttributes({
          event_type: safeEventType,
        }),
      ),
      1,
    );

    const isAlertEvent = ALERT_EVENT_TYPES.has(event.type);
    if (isAlertEvent) {
      const dataOpt = decodeAlertDataOption(event.data);
      const data = Option.getOrUndefined(dataOpt);
      const rawBounceType = event.type === "email.bounced" ? data?.bounce?.type : undefined;
      const rawBounceSubType = event.type === "email.bounced" ? data?.bounce?.subType : undefined;
      const bounceType =
        rawBounceType !== undefined && SAFE_BOUNCE_TYPES.has(rawBounceType)
          ? rawBounceType
          : undefined;
      const bounceSubType =
        rawBounceSubType !== undefined && SAFE_BOUNCE_SUBTYPES.has(rawBounceSubType)
          ? rawBounceSubType
          : undefined;
      const rawFailureReason =
        event.type === "email.failed" ? data?.failed?.reason?.trim() : undefined;
      const failureReason =
        rawFailureReason !== undefined && SAFE_FAILURE_REASON_RE.test(rawFailureReason)
          ? rawFailureReason
          : undefined;

      yield* Effect.logWarning("Resend mail delivery event received").pipe(
        Effect.annotateLogs({
          ...(bounceSubType !== undefined ? { bounce_subtype: bounceSubType } : {}),
          ...(bounceType !== undefined ? { bounce_type: bounceType } : {}),
          email_id: redactEmailId(data?.email_id),
          event_type: safeEventType,
          ...(failureReason !== undefined ? { failure_reason: failureReason } : {}),
        }),
      );
    }

    return {
      eventType: safeEventType,
      handled: isAlertEvent,
    };
  });
