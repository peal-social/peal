import {
  ChangePlanTier,
  InitializeBilling,
  PealApi,
  ResetBillingPeriod,
  StripeId,
} from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { AuthService } from "../auth/AuthService.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { timingSafeEqualHex } from "../shared/ServerHelpers.ts";
import { PostHogService } from "../telemetry/PostHogService.ts";

export const stripeWebhookAlertsCounter = Metric.counter("peal.billing.webhook_alerts", {
  description: "Total Stripe webhook billing alerts (payment failures, disputes, refunds)",
  incremental: true,
});

export const stripeWebhookErrorsCounter = Metric.counter("peal.billing.webhook_errors", {
  description: "Total Stripe webhook verification and processing errors by stage and HTTP status",
  incremental: true,
});

const STRIPE_ALERT_EVENT_TYPES = new Set([
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "charge.dispute.created",
  "charge.refunded",
]);

const failStripeWebhook = (
  status: number,
  stage: "billing_store" | "config" | "dedupe" | "domain_sync" | "payload" | "signature",
  reason: string,
): Effect.Effect<never, StripeWebhookError> => {
  const logEffect =
    status >= 500
      ? Effect.logError("Stripe webhook processing failed")
      : Effect.logWarning("Stripe webhook rejected");

  return Metric.update(
    stripeWebhookErrorsCounter.pipe(
      Metric.withAttributes({
        stage,
        status_code: String(status),
      }),
    ),
    1,
  ).pipe(
    Effect.andThen(
      logEffect.pipe(
        Effect.annotateLogs({
          stage,
          status_code: status,
        }),
      ),
    ),
    Effect.andThen(Effect.fail(new StripeWebhookError({ reason, status }))),
  );
};

export class StripeWebhookError extends Schema.TaggedError<
  StripeWebhookError,
  { readonly brand: unique symbol }
>()("StripeWebhookError", {
  reason: Schema.String,
  status: Schema.Finite,
}) {}

const STRIPE_TOLERANCE_SECONDS = 300;
const utf8Encoder = new TextEncoder();
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();
const MAX_HMAC_KEY_CACHE = 16;

interface WorkspaceStripeLockEntry {
  readonly semaphore: Semaphore.Semaphore;
  waiters: number;
}

const workspaceStripeLocks = new Map<string, WorkspaceStripeLockEntry>();

const withWorkspaceStripeLock = <A, E, R>(
  workspaceId: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      let entry = workspaceStripeLocks.get(workspaceId);
      if (entry === undefined) {
        entry = { semaphore: Semaphore.makeUnsafe(1), waiters: 0 };
        workspaceStripeLocks.set(workspaceId, entry);
      }
      entry.waiters += 1;

      return entry;
    }),
    (entry) => entry.semaphore.withPermits(1)(effect),
    (entry) =>
      Effect.sync(() => {
        entry.waiters = Math.max(0, entry.waiters - 1);
        if (entry.waiters === 0 && workspaceStripeLocks.get(workspaceId) === entry) {
          workspaceStripeLocks.delete(workspaceId);
        }
      }),
  );

const bytesToHex = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("hex");

const getHmacKey = (secret: string): Promise<CryptoKey> => {
  const cached = hmacKeyCache.get(secret);

  if (cached !== undefined) {
    return cached;
  }

  const keyPromise = globalThis.crypto.subtle.importKey(
    "raw",
    utf8Encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );

  if (hmacKeyCache.size >= MAX_HMAC_KEY_CACHE) {
    hmacKeyCache.clear();
  }

  hmacKeyCache.set(secret, keyPromise);

  return keyPromise;
};

const computeHmacSha256Hex = async (secret: string, payload: string): Promise<string> => {
  const key = await getHmacKey(secret);
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, utf8Encoder.encode(payload));

  return bytesToHex(new Uint8Array(signature));
};

/**
 * Computes a valid Stripe `Stripe-Signature` header (`t=...,v1=...`) for tests and tooling.
 */
export const signStripeWebhookPayload = (
  rawBody: string,
  secret: string,
  timestampSeconds: number,
): Effect.Effect<string> =>
  Effect.promise(async () => {
    const sig = await computeHmacSha256Hex(secret, `${String(timestampSeconds)}.${rawBody}`);

    return `t=${String(timestampSeconds)},v1=${sig}`;
  });

/**
 * Verifies a Stripe webhook `Stripe-Signature` header using HMAC-SHA256 + constant-time compare + 5m replay window.
 */
export const verifyStripeWebhookSignature = (
  rawBody: string,
  signatureHeader: string,
  secret: string,
  nowMs: number,
): Effect.Effect<{ readonly reason?: string; readonly valid: boolean }> =>
  Effect.promise(async () => {
    let timestamp: number | null = null;
    const candidates: string[] = [];

    for (const part of signatureHeader.split(",")) {
      const [key, value] = part.trim().split("=");
      if (key === "t" && value !== undefined && /^\d+$/u.test(value)) {
        const parsed = Number.parseInt(value, 10);
        if (Number.isSafeInteger(parsed)) {
          timestamp = parsed;
        }
      } else if (key === "v1" && value !== undefined && value.length > 0) {
        candidates.push(value);
      }
    }

    if (timestamp === null || candidates.length === 0) {
      return { reason: "Malformed Stripe-Signature header", valid: false };
    }

    const nowSeconds = Math.floor(nowMs / 1000);
    if (Math.abs(nowSeconds - timestamp) > STRIPE_TOLERANCE_SECONDS) {
      return { reason: "Stripe webhook timestamp outside 5-minute replay window", valid: false };
    }

    const expected = await computeHmacSha256Hex(secret, `${String(timestamp)}.${rawBody}`);
    const matched = candidates.some((candidate) => timingSafeEqualHex(candidate, expected));

    return matched
      ? { valid: true }
      : { reason: "Stripe webhook signature mismatch", valid: false };
  });

const StripeMetadataSchema = Schema.Struct({
  planTier: Schema.optional(Schema.String),
  tier: Schema.optional(Schema.String),
  workspace_id: Schema.optional(Schema.String),
  workspaceId: Schema.optional(Schema.String),
});

const StripeWebhookObjectSchema = Schema.Struct({
  amount: Schema.optional(Schema.NullOr(Schema.Finite)),
  amount_due: Schema.optional(Schema.NullOr(Schema.Finite)),
  amount_refunded: Schema.optional(Schema.NullOr(Schema.Finite)),
  attempt_count: Schema.optional(Schema.NullOr(Schema.Finite)),
  cancel_at_period_end: Schema.optional(Schema.NullOr(Schema.Boolean)),
  client_reference_id: Schema.optional(Schema.NullOr(Schema.String)),
  currency: Schema.optional(Schema.NullOr(Schema.String)),
  customer: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.optional(Schema.NullOr(Schema.String)),
  metadata: Schema.optional(Schema.NullOr(StripeMetadataSchema)),
  payment_status: Schema.optional(Schema.NullOr(Schema.String)),
  reason: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.NullOr(Schema.String)),
  subscription: Schema.optional(Schema.NullOr(Schema.String)),
});

type StripeWebhookObject = typeof StripeWebhookObjectSchema.Type;

const StripeWebhookEventSchema = Schema.fromJsonString(
  Schema.Struct({
    created: Schema.optional(Schema.Finite),
    data: Schema.Struct({
      object: StripeWebhookObjectSchema,
    }),
    id: Schema.String,
    type: Schema.String,
  }),
);

const StripeAuditMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    amount: Schema.optional(Schema.Finite),
    amountDue: Schema.optional(Schema.Finite),
    amountRefunded: Schema.optional(Schema.Finite),
    attemptCount: Schema.optional(Schema.Finite),
    currency: Schema.optional(Schema.String),
    disputeReason: Schema.optional(Schema.String),
    eventId: Schema.String,
    eventType: Schema.String,
  }),
);

const nonEmpty = (value: string | null | undefined): string | null =>
  value !== undefined && value !== null && value.length > 0 ? value : null;

const resolvePlanTier = (raw: string | null, fallback: PlanTier = "pro"): PlanTier => {
  if (raw === "pro" || raw === "agency" || raw === "scale" || raw === "free") {
    return raw;
  }

  return fallback;
};

const extractWorkspaceId = (obj: StripeWebhookObject): string | null =>
  nonEmpty(obj.metadata?.workspaceId) ??
  nonEmpty(obj.metadata?.workspace_id) ??
  nonEmpty(obj.client_reference_id);

const extractTier = (obj: StripeWebhookObject, fallback: PlanTier = "pro"): PlanTier =>
  resolvePlanTier(nonEmpty(obj.metadata?.planTier) ?? nonEmpty(obj.metadata?.tier), fallback);

const isUnpaidOrInactiveSubscriptionStatus = (status: string | null): boolean =>
  status === "canceled" ||
  status === "unpaid" ||
  status === "incomplete" ||
  status === "incomplete_expired" ||
  status === "paused" ||
  status === "expired";

export interface StripeWebhookOutcome {
  readonly deduplicated?: boolean;
  readonly eventId: string;
  readonly eventType: string;
  readonly handled: boolean;
  readonly workspaceId: string | null;
}

/**
 * Verifies and processes an inbound Stripe webhook event (`POST /webhooks/stripe`),
 * synchronizing workspace `BillingAccount` aggregates and recording audit & developer logs.
 */
export const processStripeWebhook = (input: {
  readonly rawBody: string;
  readonly signatureHeader: string | undefined;
}): Effect.Effect<
  StripeWebhookOutcome,
  StripeWebhookError,
  ServerConfig | AuthService | typeof PealApi.Client.Identifier | OperationalStore
> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const store = yield* OperationalStore;
    const maybePostHog = yield* Effect.serviceOption(PostHogService);
    const nowMs = yield* Clock.currentTimeMillis;

    if (Option.isNone(config.stripeWebhookSecret)) {
      return yield* failStripeWebhook(
        503,
        "config",
        "STRIPE_WEBHOOK_SECRET is not configured on this server",
      );
    }

    if (input.signatureHeader === undefined || input.signatureHeader.trim().length === 0) {
      return yield* failStripeWebhook(400, "signature", "Missing Stripe-Signature header");
    }

    const verification = yield* verifyStripeWebhookSignature(
      input.rawBody,
      input.signatureHeader,
      Redacted.value(config.stripeWebhookSecret.value),
      nowMs,
    );

    if (!verification.valid) {
      return yield* failStripeWebhook(
        400,
        "signature",
        verification.reason ?? "Invalid Stripe signature",
      );
    }

    const event = yield* Schema.decodeEffect(StripeWebhookEventSchema)(input.rawBody).pipe(
      Effect.catch(() => failStripeWebhook(400, "payload", "Malformed Stripe event JSON payload")),
    );

    // Atomic Stripe event.id deduplication so duplicate deliveries never double-reset or double-log.
    const isNewEvent = yield* store
      .recordStripeEventIfNew(event.id)
      .pipe(
        Effect.catch((err) =>
          failStripeWebhook(
            500,
            "dedupe",
            `Failed to record Stripe event deduplication lock: ${err.reason}`,
          ),
        ),
      );

    if (!isNewEvent) {
      return {
        deduplicated: true,
        eventId: event.id,
        eventType: event.type,
        handled: false,
        workspaceId: extractWorkspaceId(event.data.object),
      };
    }

    const isAlertEvent = STRIPE_ALERT_EVENT_TYPES.has(event.type);

    const recordAlertSignal = (resolvedWorkspaceId: string | null, obj: StripeWebhookObject) =>
      Metric.update(
        stripeWebhookAlertsCounter.pipe(
          Metric.withAttributes({
            event_type: event.type,
            workspace_resolved: resolvedWorkspaceId !== null ? "true" : "false",
          }),
        ),
        1,
      ).pipe(
        Effect.andThen(
          Effect.logWarning("Stripe billing alert webhook received").pipe(
            Effect.annotateLogs({
              ...(obj.attempt_count !== null && obj.attempt_count !== undefined
                ? { attempt_count: obj.attempt_count }
                : {}),
              ...(nonEmpty(obj.reason) !== null ? { dispute_reason: nonEmpty(obj.reason) } : {}),
              event_id: event.id,
              event_type: event.type,
              workspace_resolved: resolvedWorkspaceId !== null,
            }),
          ),
        ),
      );

    const processEventBody = Effect.gen(function* () {
      const obj = event.data.object;
      const workspaceIdRaw = extractWorkspaceId(obj);

      if (workspaceIdRaw === null) {
        if (isAlertEvent) {
          yield* recordAlertSignal(null, obj);
          return {
            eventId: event.id,
            eventType: event.type,
            handled: true,
            workspaceId: null,
          };
        }

        return {
          eventId: event.id,
          eventType: event.type,
          handled: false,
          workspaceId: null,
        };
      }

      const workspaceId = WorkspaceId.make(workspaceIdRaw);

      return yield* withWorkspaceStripeLock(
        workspaceId,
        Effect.gen(function* () {
          const existingBilling = yield* store
            .getWorkspaceBilling(workspaceId)
            .pipe(
              Effect.catch((err) =>
                failStripeWebhook(
                  500,
                  "billing_store",
                  `Failed to read workspace billing snapshot: ${err.reason}`,
                ),
              ),
            );

          // Ignore out-of-order Stripe lifecycle events older than the workspace's persisted event
          // watermark. Never suppress alert events (failed payments, disputes, refunds).
          if (
            !isAlertEvent &&
            event.created !== undefined &&
            existingBilling?.lastStripeEventCreated !== null &&
            existingBilling?.lastStripeEventCreated !== undefined &&
            event.created < existingBilling.lastStripeEventCreated
          ) {
            return {
              eventId: event.id,
              eventType: event.type,
              handled: false,
              workspaceId,
            };
          }

          const headers = yield* auth.internalSystemHeaders("stripe-webhook");
          const customerIdRaw = nonEmpty(obj.customer);
          const subscriptionIdRaw =
            nonEmpty(obj.subscription) ??
            (event.type.startsWith("customer.subscription.") ? nonEmpty(obj.id) : null);
          const stripeCustomerId = customerIdRaw !== null ? StripeId.make(customerIdRaw) : null;
          const stripeSubscriptionId =
            subscriptionIdRaw !== null ? StripeId.make(subscriptionIdRaw) : null;
          const cancelAtPeriodEnd = obj.cancel_at_period_end === true;

          let handled = false;
          let syncedTier: PlanTier | null = null;
          let emittedFunnelEvent: "plan_upgraded" | "plan_canceled" | null = null;

          if (
            event.type === "checkout.session.completed" ||
            event.type === "customer.subscription.created" ||
            event.type === "customer.subscription.updated"
          ) {
            const status = nonEmpty(obj.status);
            const paymentStatus = nonEmpty(obj.payment_status);
            const isCheckoutUnpaid =
              event.type === "checkout.session.completed" && paymentStatus === "unpaid";

            const currentEntitlements = yield* peal.WorkspaceEntitlements.get(workspaceId, {
              headers,
            }).pipe(Effect.orElseSucceed(() => null));
            const existingPaidTier: PlanTier =
              currentEntitlements !== null &&
              (currentEntitlements.tier === "pro" ||
                currentEntitlements.tier === "agency" ||
                currentEntitlements.tier === "scale")
                ? currentEntitlements.tier
                : "pro";

            const tier =
              isUnpaidOrInactiveSubscriptionStatus(status) || isCheckoutUnpaid
                ? "free"
                : extractTier(obj, existingPaidTier);
            const effectiveHasPaymentMethod =
              tier !== "free" ? true : (currentEntitlements?.hasPaymentMethod ?? false);

            yield* peal
              .InitializeBilling(
                new InitializeBilling({
                  billingEnabled: config.billingEnabled,
                  workspaceId,
                }),
                { headers },
              )
              .pipe(Effect.ignore);

            yield* peal
              .ChangePlanTier(
                new ChangePlanTier({
                  cancelAtPeriodEnd,
                  hasPaymentMethod: effectiveHasPaymentMethod,
                  stripeCustomerId,
                  stripeSubscriptionId,
                  tier,
                  workspaceId,
                }),
                { headers },
              )
              .pipe(
                Effect.catch((err) =>
                  failStripeWebhook(
                    500,
                    "domain_sync",
                    `Failed to apply Stripe tier update: ${String(err)}`,
                  ),
                ),
              );
            syncedTier = config.billingEnabled ? tier : "selfHosted";
            if (tier !== "free" && existingBilling?.tier !== syncedTier) {
              emittedFunnelEvent = "plan_upgraded";
            } else if (
              tier === "free" &&
              existingBilling !== null &&
              existingBilling.tier !== "free" &&
              existingBilling.tier !== "selfHosted"
            ) {
              emittedFunnelEvent = "plan_canceled";
            }
            handled = true;
          } else if (event.type === "customer.subscription.deleted") {
            // Ignore deletion webhooks for superseded subscriptions so cancelling an old subscription
            // never downgrades a workspace that already upgraded/resubscribed to a newer subscription.
            if (
              existingBilling !== null &&
              existingBilling.stripeSubscriptionId !== null &&
              existingBilling.stripeSubscriptionId.length > 0 &&
              existingBilling.stripeSubscriptionId !== subscriptionIdRaw
            ) {
              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }

            // Preserve `hasPaymentMethod` and `stripeCustomerId` on subscription deletion so the
            // owner can still invoke 1-click `RemovePaymentMethod` to detach saved cards in Stripe!
            const currentEntitlements = yield* peal.WorkspaceEntitlements.get(workspaceId, {
              headers,
            }).pipe(Effect.orElseSucceed(() => null));
            const effectiveCustomerId =
              stripeCustomerId ??
              (existingBilling?.stripeCustomerId !== null &&
              existingBilling?.stripeCustomerId !== undefined &&
              existingBilling.stripeCustomerId.length > 0
                ? StripeId.make(existingBilling.stripeCustomerId)
                : null);

            yield* peal
              .ChangePlanTier(
                new ChangePlanTier({
                  cancelAtPeriodEnd: false,
                  hasPaymentMethod: currentEntitlements?.hasPaymentMethod ?? true,
                  stripeCustomerId: effectiveCustomerId,
                  stripeSubscriptionId: null,
                  tier: "free",
                  workspaceId,
                }),
                { headers },
              )
              .pipe(
                Effect.catchTag("BillingNotActive", () => Effect.void),
                Effect.catch((err) =>
                  failStripeWebhook(
                    500,
                    "domain_sync",
                    `Failed to apply Stripe subscription deletion: ${String(err)}`,
                  ),
                ),
              );
            syncedTier = config.billingEnabled ? "free" : "selfHosted";
            emittedFunnelEvent = "plan_canceled";
            handled = true;
          } else if (event.type === "invoice.paid") {
            yield* peal
              .ResetBillingPeriod(new ResetBillingPeriod({ workspaceId }), { headers })
              .pipe(Effect.ignore);
            handled = true;
          } else if (isAlertEvent) {
            yield* recordAlertSignal(workspaceId, obj);
            handled = true;
          } else if (event.type === "payment_method.detached") {
            // Detaching an old/expired card while a paid subscription is active must NOT silently downgrade
            // the workspace to "free"; subscription cancellation is governed by customer.subscription.deleted.
            // Fail closed with HTTP 500 if WorkspaceEntitlements cannot be read so paid workspaces are never downgraded.
            const currentEntitlements = yield* peal.WorkspaceEntitlements.get(workspaceId, {
              headers,
            }).pipe(
              Effect.catch((err) =>
                failStripeWebhook(
                  500,
                  "domain_sync",
                  `Failed to read workspace entitlements for payment_method.detached: ${String(err)}`,
                ),
              ),
            );

            if (currentEntitlements !== null && currentEntitlements.tier === "free") {
              yield* peal
                .ChangePlanTier(
                  new ChangePlanTier({
                    cancelAtPeriodEnd: currentEntitlements.cancelAtPeriodEnd,
                    hasPaymentMethod: false,
                    stripeCustomerId,
                    stripeSubscriptionId,
                    tier: "free",
                    workspaceId,
                  }),
                  { headers },
                )
                .pipe(
                  Effect.catchTag("BillingNotActive", () => Effect.void),
                  Effect.catch((err) =>
                    failStripeWebhook(
                      500,
                      "domain_sync",
                      `Failed to clear payment method on free workspace: ${String(err)}`,
                    ),
                  ),
                );
            }
            handled = true;
          }

          if (syncedTier !== null) {
            yield* store
              .upsertWorkspaceBilling({
                billingEnabled: config.billingEnabled,
                byoXAppConfigured: existingBilling?.byoXAppConfigured ?? false,
                ...(event.created !== undefined ? { lastStripeEventCreated: event.created } : {}),
                stripeCustomerId: stripeCustomerId ?? existingBilling?.stripeCustomerId ?? null,
                stripeSubscriptionId:
                  event.type === "customer.subscription.deleted"
                    ? null
                    : (stripeSubscriptionId ?? existingBilling?.stripeSubscriptionId ?? null),
                tier: syncedTier,
                workspaceId,
              })
              .pipe(
                Effect.catch((err) =>
                  failStripeWebhook(
                    500,
                    "billing_store",
                    `Failed to persist workspace billing snapshot: ${err.reason}`,
                  ),
                ),
              );
          }

          if (handled) {
            const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
            const currency = nonEmpty(obj.currency);
            const disputeReason = nonEmpty(obj.reason);
            const metadataJson = yield* Schema.encodeEffect(StripeAuditMetadataSchema)({
              ...(obj.amount !== null && obj.amount !== undefined ? { amount: obj.amount } : {}),
              ...(obj.amount_due !== null && obj.amount_due !== undefined
                ? { amountDue: obj.amount_due }
                : {}),
              ...(obj.amount_refunded !== null && obj.amount_refunded !== undefined
                ? { amountRefunded: obj.amount_refunded }
                : {}),
              ...(obj.attempt_count !== null && obj.attempt_count !== undefined
                ? { attemptCount: obj.attempt_count }
                : {}),
              ...(currency !== null ? { currency } : {}),
              ...(disputeReason !== null ? { disputeReason } : {}),
              eventId: event.id,
              eventType: event.type,
            }).pipe(Effect.orElseSucceed(() => "{}"));
            yield* store
              .recordAuditEvent({
                action: `billing.stripe.${event.type}`,
                actorId: "system:stripe",
                actorKind: "system",
                actorLabel: "Stripe Billing Webhook",
                category: "workspace",
                createdAtIso,
                id: `aud_stripe_${event.id}`,
                ipAddress: "stripe-webhook",
                metadataJson,
                targetId: workspaceId,
                workspaceId,
              })
              .pipe(Effect.ignore);

            yield* store
              .recordDeveloperLog({
                createdAtIso,
                endpoint: "/webhooks/stripe",
                id: `log_stripe_${event.id}`,
                kind: "webhook",
                latencyMs: 12,
                method: "POST",
                requestSummary: `${event.type} (${event.id})`,
                responseSummary: isAlertEvent
                  ? "200 OK — billing alert recorded"
                  : "200 OK — billing aggregate synchronized",
                statusCode: 200,
                workspaceId,
              })
              .pipe(Effect.ignore);

            if (emittedFunnelEvent !== null && Option.isSome(maybePostHog)) {
              yield* maybePostHog.value.capture({
                distinctId: workspaceId,
                event: emittedFunnelEvent,
                properties: {
                  event_type: event.type,
                  ...(syncedTier !== null ? { tier: syncedTier } : {}),
                },
                workspaceId,
              });
            }
          }

          return {
            eventId: event.id,
            eventType: event.type,
            handled,
            workspaceId,
          };
        }),
      );
    });

    // Release event.id deduplication lock on ANY non-success exit (typed failure, defect, or
    // fiber interruption) so Stripe retries are never permanently swallowed after transient crashes.
    return yield* processEventBody.pipe(
      Effect.onError(() => store.deleteStripeEvent(event.id).pipe(Effect.ignore)),
    );
  });
