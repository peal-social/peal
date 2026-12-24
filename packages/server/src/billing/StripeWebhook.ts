import type { StripeOpContext } from "@distilled.cloud/stripe";
import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import { GetSubscription } from "@distilled.cloud/stripe/stripe";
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
import * as HttpClient from "effect/http/HttpClient";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { AuthService } from "../auth/AuthService.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { timingSafeEqualHex } from "../shared/ServerHelpers.ts";
import { PostHogService } from "../telemetry/PostHogService.ts";
import { undoExtraStripeSubscription } from "./StripeRefund.ts";
import {
  isStripeAlreadyGoneError,
  isTerminalSubscriptionStatus,
  readStripeInvoiceStanding,
  settleStripeBalance,
} from "./StripeSettlement.ts";

export const stripeWebhookAlertsCounter = Metric.counter("peal.billing.webhook_alerts", {
  description: "Total Stripe webhook billing alerts (payment failures, disputes, refunds)",
  incremental: true,
});

export const stripeWebhookErrorsCounter = Metric.counter("peal.billing.webhook_errors", {
  description: "Total Stripe webhook verification and processing errors by stage and HTTP status",
  incremental: true,
});

const STRIPE_ALERT_EVENT_TYPES = new Set([
  // Stripe can't work out the tax, usually a bad address: the invoice is never charged.
  "invoice.finalization_failed",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "charge.dispute.created",
  "charge.refunded",
]);

const failStripeWebhook = (
  status: number,
  stage:
    | "billing_store"
    | "config"
    | "dedupe"
    | "domain_sync"
    | "payload"
    | "signature"
    | "stripe_fetch",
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

/** Runs one billing change at a time for each workspace. */
export const withWorkspaceStripeLock = <A, E, R>(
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

const StripeSubscriptionItemSchema = Schema.Struct({
  id: Schema.optional(Schema.NullOr(Schema.String)),
  price: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        id: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});

const StripeSubscriptionDetailsSchema = Schema.Struct({
  metadata: Schema.optional(Schema.NullOr(StripeMetadataSchema)),
  subscription: Schema.optional(Schema.NullOr(Schema.String)),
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
  customer_details: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ tax_ids: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))) }),
    ),
  ),
  id: Schema.optional(Schema.NullOr(Schema.String)),
  items: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        data: Schema.optional(Schema.Array(StripeSubscriptionItemSchema)),
      }),
    ),
  ),
  metadata: Schema.optional(Schema.NullOr(StripeMetadataSchema)),
  parent: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        subscription_details: Schema.optional(Schema.NullOr(StripeSubscriptionDetailsSchema)),
      }),
    ),
  ),
  payment_status: Schema.optional(Schema.NullOr(Schema.String)),
  reason: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.NullOr(Schema.String)),
  subscription: Schema.optional(Schema.NullOr(Schema.String)),
  subscription_details: Schema.optional(Schema.NullOr(StripeSubscriptionDetailsSchema)),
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
  nonEmpty(obj.parent?.subscription_details?.metadata?.workspaceId) ??
  nonEmpty(obj.parent?.subscription_details?.metadata?.workspace_id) ??
  nonEmpty(obj.subscription_details?.metadata?.workspaceId) ??
  nonEmpty(obj.subscription_details?.metadata?.workspace_id) ??
  nonEmpty(obj.client_reference_id);

const extractPriceIdFromObject = (obj: StripeWebhookObject): string | null =>
  nonEmpty(obj.items?.data?.[0]?.price?.id);

export const tierFromPriceId = (
  priceId: string | null | undefined,
  config: Pick<ServerConfigValues, "stripePriceAgency" | "stripePricePro" | "stripePriceScale">,
): PlanTier | null => {
  const normalized = nonEmpty(priceId);
  if (normalized === null) {
    return null;
  }

  if (Option.isSome(config.stripePricePro) && normalized === config.stripePricePro.value) {
    return "pro";
  }

  if (Option.isSome(config.stripePriceAgency) && normalized === config.stripePriceAgency.value) {
    return "agency";
  }

  if (Option.isSome(config.stripePriceScale) && normalized === config.stripePriceScale.value) {
    return "scale";
  }

  return null;
};

const extractTier = (
  obj: StripeWebhookObject,
  config: Pick<ServerConfigValues, "stripePriceAgency" | "stripePricePro" | "stripePriceScale">,
  authoritativePriceId: string | null,
  fallback: PlanTier = "pro",
): PlanTier =>
  tierFromPriceId(authoritativePriceId ?? extractPriceIdFromObject(obj), config) ??
  resolvePlanTier(
    nonEmpty(obj.metadata?.planTier) ??
      nonEmpty(obj.metadata?.tier) ??
      nonEmpty(obj.parent?.subscription_details?.metadata?.planTier) ??
      nonEmpty(obj.parent?.subscription_details?.metadata?.tier),
    fallback,
  );

const isUnpaidOrInactiveSubscriptionStatus = (status: string | null): boolean =>
  status === "canceled" ||
  status === "unpaid" ||
  status === "incomplete" ||
  status === "incomplete_expired" ||
  status === "paused" ||
  status === "expired";

const PAID_TIERS_LOW_TO_HIGH: readonly PlanTier[] = ["pro", "agency", "scale"];

export const paidTierRank = (tier: PlanTier | undefined): number =>
  tier === undefined ? -1 : PAID_TIERS_LOW_TO_HIGH.indexOf(tier);

const isInitialUnpaidStatus = (status: string | null): boolean =>
  status === "incomplete" || status === "incomplete_expired";

/**
 * Whether the plan was bought as a business, or `undefined` when the event doesn't say. Only a tax ID
 * given at checkout counts: a wrong "yes" would hide a consumer's legal right to withdraw. The end of
 * a plan clears it, so it never carries over to the next purchase.
 */
const boughtAsBusinessFrom = (type: string, obj: StripeWebhookObject): boolean | undefined => {
  if (type === "checkout.session.completed") {
    return (obj.customer_details?.tax_ids?.length ?? 0) > 0;
  }

  return type === "customer.subscription.deleted" ? false : undefined;
};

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
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const nowMs = yield* Clock.currentTimeMillis;
    const stripeApiKey = Option.getOrNull(config.stripeApiKey);
    const stripeHttp = Option.getOrNull(maybePublicHttp);
    const callStripe =
      stripeApiKey !== null && stripeHttp !== null
        ? <A, E>(request: Effect.Effect<A, E, StripeOpContext>) =>
            request.pipe(
              Effect.provide(StripeCredentials.credentials({ apiKey: stripeApiKey })),
              Effect.provideService(HttpClient.HttpClient, stripeHttp.client),
            )
        : null;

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

    /**
     * Skips an event that was processed before, and records this one only once it is processed. When
     * the work is cut off, even by the end of the process, Stripe sends the event again and the work
     * is done then. Run it under the workspace lock, so two deliveries of an event wait for each other.
     */
    const processOnce = <E, R>(
      process: Effect.Effect<StripeWebhookOutcome, E, R>,
    ): Effect.Effect<StripeWebhookOutcome, E | StripeWebhookError, R> =>
      Effect.gen(function* () {
        const isProcessed = yield* store
          .hasStripeEvent(event.id)
          .pipe(
            Effect.catch((err) =>
              failStripeWebhook(500, "dedupe", `Failed to look up the Stripe event: ${err.reason}`),
            ),
          );
        if (isProcessed) {
          return {
            deduplicated: true,
            eventId: event.id,
            eventType: event.type,
            handled: false,
            workspaceId: extractWorkspaceId(event.data.object),
          };
        }

        const outcome = yield* process;
        yield* store
          .recordStripeEvent(event.id)
          .pipe(
            Effect.catch((err) =>
              failStripeWebhook(
                500,
                "dedupe",
                `Failed to record the processed Stripe event: ${err.reason}`,
              ),
            ),
          );

        return outcome;
      });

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

    const processEvent = Effect.gen(function* () {
      const obj = event.data.object;
      const workspaceIdRaw = extractWorkspaceId(obj);

      if (workspaceIdRaw === null) {
        return yield* processOnce(
          (isAlertEvent ? recordAlertSignal(null, obj) : Effect.void).pipe(
            Effect.as({
              eventId: event.id,
              eventType: event.type,
              handled: isAlertEvent,
              workspaceId: null,
            }),
          ),
        );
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

          const subscriptionIdRaw =
            nonEmpty(obj.subscription) ??
            nonEmpty(obj.parent?.subscription_details?.subscription) ??
            (event.type.startsWith("customer.subscription.") ? nonEmpty(obj.id) : null);
          const skipped: StripeWebhookOutcome = {
            eventId: event.id,
            eventType: event.type,
            handled: false,
            workspaceId,
          };

          /** Reads the subscription as it is now, or `null` when Stripe no longer knows it. */
          const readLiveSubscription = (
            call: NonNullable<typeof callStripe>,
            subscriptionId: string,
          ) =>
            call(GetSubscription({ subscription_exposed_id: subscriptionId })).pipe(
              Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
              Effect.catch((err) =>
                failStripeWebhook(
                  500,
                  "stripe_fetch",
                  `Failed to fetch authoritative Stripe subscription ${subscriptionId}: ${String(err)}`,
                ),
              ),
            );

          const undoExtraSubscription = (
            call: NonNullable<typeof callStripe>,
            subscriptionId: string,
          ) =>
            call(undoExtraStripeSubscription({ subscriptionId, workspaceId })).pipe(
              Effect.catch((err) =>
                failStripeWebhook(
                  500,
                  "stripe_fetch",
                  `Failed to refund the extra Stripe subscription ${subscriptionId}: ${String(err)}`,
                ),
              ),
            );

          const isNewSubscriptionEvent =
            event.type === "checkout.session.completed" ||
            event.type === "customer.subscription.created";
          const storedSubscriptionId = nonEmpty(existingBilling?.stripeSubscriptionId);

          // A second payment, for example on a Checkout page left open in another tab, starts a second
          // subscription. The first one stays. This runs before the check on the event's age, because
          // a late event still means the customer pays twice.
          if (
            callStripe !== null &&
            storedSubscriptionId !== null &&
            subscriptionIdRaw !== null &&
            storedSubscriptionId !== subscriptionIdRaw &&
            (isNewSubscriptionEvent || event.type === "invoice.paid")
          ) {
            const stored = yield* readLiveSubscription(callStripe, storedSubscriptionId);
            if (
              stored !== null &&
              stored.status !== "incomplete" &&
              !isTerminalSubscriptionStatus(stored.status)
            ) {
              yield* undoExtraSubscription(callStripe, subscriptionIdRaw);

              return skipped;
            }
            // Its first payment never went through, and it must not go through after this one.
            if (isNewSubscriptionEvent) {
              yield* undoExtraSubscription(callStripe, storedSubscriptionId);
            }
          }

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

          // The final invoice of an erased workspace is reported after its data is gone. Recording
          // that event would store new rows for a workspace that must stay erased.
          if ((isAlertEvent || event.type === "invoice.paid") && existingBilling === null) {
            const isErased = yield* peal.WorkspaceEntitlements.get(workspaceId, { headers }).pipe(
              Effect.map((view) => view === null || view.closed),
              Effect.orElseSucceed(() => false),
            );
            if (isErased) {
              if (isAlertEvent) {
                yield* recordAlertSignal(workspaceId, event.data.object);
              }

              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }
          }

          let customerIdRaw = nonEmpty(obj.customer);
          let stripeCustomerId = customerIdRaw !== null ? StripeId.make(customerIdRaw) : null;
          const stripeSubscriptionId =
            subscriptionIdRaw !== null ? StripeId.make(subscriptionIdRaw) : null;
          let cancelAtPeriodEnd = obj.cancel_at_period_end === true;

          const isPlanPaid = (call: NonNullable<typeof callStripe>, subscriptionId: string) =>
            call(readStripeInvoiceStanding(subscriptionId)).pipe(
              Effect.map((standing) => standing === "paidUp"),
              Effect.catch((err) =>
                failStripeWebhook(
                  500,
                  "stripe_fetch",
                  `Failed to fetch the invoices of Stripe subscription ${subscriptionId}: ${String(err)}`,
                ),
              ),
            );

          /**
           * Stores the plan, or returns `false` when the workspace is erased. Erasure deletes the
           * billing account, and a new one would never be cleaned up, so an account is only created
           * for a workspace that still exists.
           */
          const changePlan = (
            plan: Pick<
              ChangePlanTier,
              | "cancelAtPeriodEnd"
              | "hasPaymentMethod"
              | "stripeCustomerId"
              | "stripeSubscriptionId"
              | "tier"
            >,
          ) =>
            Effect.gen(function* () {
              const change = peal.ChangePlanTier(new ChangePlanTier({ ...plan, workspaceId }), {
                headers,
              });
              const createAndChange = peal
                .InitializeBilling(
                  new InitializeBilling({ billingEnabled: config.billingEnabled, workspaceId }),
                  { headers },
                )
                .pipe(Effect.ignore, Effect.andThen(change), Effect.as(true));
              const createIfWorkspaceExists = Effect.gen(function* () {
                const workspace = yield* peal.WorkspaceMembers.get(workspaceId, { headers });

                return workspace === null || workspace.erased ? false : yield* createAndChange;
              });

              return yield* existingBilling === null
                ? createIfWorkspaceExists
                : change.pipe(
                    Effect.as(true),
                    Effect.catchTag("BillingNotActive", () => createIfWorkspaceExists),
                  );
            }).pipe(
              Effect.catch((err) =>
                failStripeWebhook(
                  500,
                  "domain_sync",
                  `Failed to apply Stripe tier update: ${String(err)}`,
                ),
              ),
            );

          let handled = false;
          let syncedTier: PlanTier | null = null;
          let emittedFunnelEvent: "plan_upgraded" | "plan_canceled" | null = null;

          if (
            event.type === "checkout.session.completed" ||
            event.type === "customer.subscription.created" ||
            event.type === "customer.subscription.updated"
          ) {
            // Ignore updates for superseded subscriptions (just as `deleted` already does) so a
            // stale renewal or status update from an older subscription never overwrites the active plan.
            if (
              event.type === "customer.subscription.updated" &&
              existingBilling !== null &&
              existingBilling.stripeSubscriptionId !== null &&
              existingBilling.stripeSubscriptionId.length > 0 &&
              subscriptionIdRaw !== null &&
              existingBilling.stripeSubscriptionId !== subscriptionIdRaw
            ) {
              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }

            let status = nonEmpty(obj.status);
            let authoritativePriceId: string | null = null;

            // Fetch authoritative subscription state from Stripe when API credentials and HTTP are
            // available so out-of-order / same-second webhook deliveries (e.g. updated(active)
            // followed by late created(incomplete) in the same second) reflect live Stripe state.
            if (
              (event.type === "customer.subscription.created" ||
                event.type === "customer.subscription.updated") &&
              subscriptionIdRaw !== null &&
              callStripe !== null
            ) {
              const liveSub = yield* readLiveSubscription(callStripe, subscriptionIdRaw);

              if (liveSub === null) {
                status = "canceled";
                cancelAtPeriodEnd = false;
              } else {
                status = nonEmpty(liveSub.status) ?? status;
                cancelAtPeriodEnd = liveSub.cancel_at_period_end === true;
                authoritativePriceId = nonEmpty(liveSub.items?.data?.[0]?.price?.id);
                const liveCustomerId = Predicate.isString(liveSub.customer)
                  ? nonEmpty(liveSub.customer)
                  : nonEmpty(liveSub.customer?.id);
                if (liveCustomerId !== null) {
                  customerIdRaw = liveCustomerId;
                  stripeCustomerId = StripeId.make(liveCustomerId);
                }
              }
            }

            // Guard against same-second or out-of-order initial creation events (e.g. a late
            // `created(incomplete)` arriving in the same second as `updated(active)`) downgrading
            // an already-active paid subscription even when Stripe API fetch is unavailable.
            const hasExistingPaidSub =
              existingBilling !== null &&
              existingBilling.tier !== "free" &&
              existingBilling.tier !== "selfHosted" &&
              existingBilling.stripeSubscriptionId !== null &&
              existingBilling.stripeSubscriptionId === subscriptionIdRaw;
            const sameSecondAsWatermark =
              event.created !== undefined &&
              existingBilling?.lastStripeEventCreated === event.created;
            if (
              hasExistingPaidSub &&
              ((event.type === "customer.subscription.created" &&
                isUnpaidOrInactiveSubscriptionStatus(status)) ||
                (sameSecondAsWatermark && isInitialUnpaidStatus(status)))
            ) {
              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }

            const paymentStatus = nonEmpty(obj.payment_status);
            const isCheckoutUnpaid =
              event.type === "checkout.session.completed" && paymentStatus === "unpaid";

            const currentEntitlements = yield* peal.WorkspaceEntitlements.get(workspaceId, {
              headers,
            }).pipe(Effect.orElseSucceed(() => null));
            // No billing is stored for this workspace, so it was erased and has no plan to end.
            if (
              existingBilling === null &&
              currentEntitlements === null &&
              isUnpaidOrInactiveSubscriptionStatus(status)
            ) {
              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }
            const existingPaidTier: PlanTier =
              currentEntitlements !== null &&
              (currentEntitlements.tier === "pro" ||
                currentEntitlements.tier === "agency" ||
                currentEntitlements.tier === "scale")
                ? currentEntitlements.tier
                : "pro";

            const nextTier =
              isUnpaidOrInactiveSubscriptionStatus(status) || isCheckoutUnpaid
                ? "free"
                : extractTier(obj, config, authoritativePriceId, existingPaidTier);
            const currentTier = currentEntitlements?.tier ?? existingBilling?.tier;
            const isUpgrade =
              config.billingEnabled && paidTierRank(nextTier) > paidTierRank(currentTier);
            const isUnpaidUpgrade =
              isUpgrade &&
              event.type !== "checkout.session.completed" &&
              (status === "past_due" ||
                (callStripe !== null &&
                  subscriptionIdRaw !== null &&
                  !(yield* isPlanPaid(callStripe, subscriptionIdRaw))));
            // Until a higher plan is paid, the workspace keeps the one it has. `invoice.paid`
            // grants the higher one later.
            const heldTier =
              currentTier !== undefined && paidTierRank(currentTier) >= 0 ? currentTier : "free";
            const tier = isUnpaidUpgrade ? heldTier : nextTier;
            const effectiveHasPaymentMethod =
              tier !== "free" ? true : (currentEntitlements?.hasPaymentMethod ?? false);

            const isStored = yield* changePlan({
              cancelAtPeriodEnd,
              hasPaymentMethod: effectiveHasPaymentMethod,
              stripeCustomerId,
              stripeSubscriptionId,
              tier,
            });
            if (!isStored) {
              // Erasure ends the stored subscription, and knows no other.
              if (
                isNewSubscriptionEvent &&
                callStripe !== null &&
                subscriptionIdRaw !== null &&
                storedSubscriptionId !== subscriptionIdRaw
              ) {
                yield* undoExtraSubscription(callStripe, subscriptionIdRaw);
              }

              return skipped;
            }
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

            const billingActive = yield* peal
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
                Effect.as(true),
                Effect.catchTag("BillingNotActive", () => Effect.succeed(false)),
                Effect.catch((err) =>
                  failStripeWebhook(
                    500,
                    "domain_sync",
                    `Failed to apply Stripe subscription deletion: ${String(err)}`,
                  ),
                ),
              );

            // When a workspace has already been erased (no DB billing row and billing aggregate
            // is Closed/Absent), ignore late subscription.deleted webhooks so erasure is never undone.
            if (!billingActive && existingBilling === null) {
              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }

            // No later invoice will pick up the extra Scale accounts billed since the last one.
            if (effectiveCustomerId !== null && callStripe !== null) {
              yield* callStripe(
                settleStripeBalance({
                  customerId: effectiveCustomerId,
                  endedSubscription: null,
                  workspaceId,
                }),
              ).pipe(
                Effect.catch((err) =>
                  failStripeWebhook(
                    500,
                    "stripe_fetch",
                    `Failed to settle the ended Stripe subscription: ${String(err)}`,
                  ),
                ),
              );
            }

            syncedTier = config.billingEnabled ? "free" : "selfHosted";
            emittedFunnelEvent = "plan_canceled";
            handled = true;
          } else if (event.type === "invoice.paid") {
            if (
              existingBilling !== null &&
              existingBilling.stripeSubscriptionId !== null &&
              existingBilling.stripeSubscriptionId.length > 0 &&
              subscriptionIdRaw !== null &&
              existingBilling.stripeSubscriptionId !== subscriptionIdRaw
            ) {
              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }

            yield* peal
              .ResetBillingPeriod(new ResetBillingPeriod({ workspaceId }), { headers })
              .pipe(Effect.ignore);

            // A held upgrade is paid now. Stripe sends no subscription event when the subscription
            // was already active, for example when a bank debit takes days.
            if (
              config.billingEnabled &&
              callStripe !== null &&
              stripeSubscriptionId !== null &&
              existingBilling?.stripeSubscriptionId === stripeSubscriptionId
            ) {
              const liveSub = yield* readLiveSubscription(callStripe, stripeSubscriptionId);
              const paidTier = tierFromPriceId(liveSub?.items?.data?.[0]?.price?.id, config);
              const entitlements = yield* peal.WorkspaceEntitlements.get(workspaceId, {
                headers,
              }).pipe(Effect.orElseSucceed(() => null));
              // When this event was cut off, the account can have the plan while the row does not.
              const lowestRank = Math.min(
                paidTierRank(existingBilling.tier),
                paidTierRank(entitlements?.tier ?? existingBilling.tier),
              );
              if (
                liveSub !== null &&
                paidTier !== null &&
                !isUnpaidOrInactiveSubscriptionStatus(nonEmpty(liveSub.status)) &&
                paidTierRank(paidTier) > lowestRank &&
                (yield* isPlanPaid(callStripe, stripeSubscriptionId))
              ) {
                const isStored = yield* changePlan({
                  cancelAtPeriodEnd: liveSub.cancel_at_period_end === true,
                  hasPaymentMethod: true,
                  stripeCustomerId:
                    stripeCustomerId ??
                    (existingBilling.stripeCustomerId !== null
                      ? StripeId.make(existingBilling.stripeCustomerId)
                      : null),
                  stripeSubscriptionId,
                  tier: paidTier,
                });
                if (!isStored) {
                  return skipped;
                }
                syncedTier = paidTier;
                emittedFunnelEvent = "plan_upgraded";
              }
            }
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
            const boughtAsBusiness = boughtAsBusinessFrom(event.type, obj);
            const snapshot = {
              billingEnabled: config.billingEnabled,
              ...(boughtAsBusiness !== undefined ? { boughtAsBusiness } : {}),
              byoXAppConfigured: existingBilling?.byoXAppConfigured ?? false,
              ...(event.created !== undefined ? { lastStripeEventCreated: event.created } : {}),
              stripeCustomerId: stripeCustomerId ?? existingBilling?.stripeCustomerId ?? null,
              stripeSubscriptionId:
                event.type === "customer.subscription.deleted"
                  ? null
                  : (stripeSubscriptionId ?? existingBilling?.stripeSubscriptionId ?? null),
              tier: syncedTier,
              workspaceId,
            };
            const stored = yield* (
              existingBilling === null
                ? store.upsertWorkspaceBilling(snapshot).pipe(Effect.as(true))
                : store.updateWorkspaceBilling(snapshot)
            ).pipe(
              Effect.catch((err) =>
                failStripeWebhook(
                  500,
                  "billing_store",
                  `Failed to persist workspace billing snapshot: ${err.reason}`,
                ),
              ),
            );
            // The row is gone when the workspace was erased while Stripe answered. Nothing may be
            // stored for it again.
            if (!stored) {
              return {
                eventId: event.id,
                eventType: event.type,
                handled: false,
                workspaceId,
              };
            }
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
        }).pipe(processOnce),
      );
    });

    return yield* processEvent;
  });
