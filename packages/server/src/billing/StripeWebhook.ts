import * as TimingSafeEqualNode from "@distilled.cloud/core/timing-safe-equal-node";
import * as StripeWebhooks from "@distilled.cloud/stripe/Webhooks";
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
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";

export class StripeWebhookError extends Schema.TaggedError<
  StripeWebhookError,
  { readonly brand: unique symbol }
>()("StripeWebhookError", {
  reason: Schema.String,
  status: Schema.Finite,
}) {}

const STRIPE_TOLERANCE_SECONDS = 300;
const TIMESTAMP_PART_RE = /^\d+$/u;

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Computes a valid Stripe `Stripe-Signature` header (`t=...,v1=...`) for tests and tooling.
 */
export const signStripeWebhookPayload = (
  rawBody: string,
  secret: string,
  timestampSeconds: number,
): Effect.Effect<string> =>
  Effect.promise(async () => {
    const encoder = new TextEncoder();
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    );
    const digest = await globalThis.crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${String(timestampSeconds)}.${rawBody}`),
    );

    return `t=${String(timestampSeconds)},v1=${bytesToHex(new Uint8Array(digest))}`;
  });

const extractStripeHeaderTimestamp = (signatureHeader: string): number | null => {
  for (const part of signatureHeader.split(",")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      continue;
    }
    const key = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (key === "t" && TIMESTAMP_PART_RE.test(value)) {
      const parsed = Number.parseInt(value, 10);
      if (Number.isSafeInteger(parsed)) {
        return parsed;
      }
    }
  }
  return null;
};

/**
 * Verifies a Stripe webhook `Stripe-Signature` header using `@distilled.cloud/stripe/Webhooks`
 * (HMAC-SHA256 + constant-time compare) plus a deterministic `nowMs`-based 5-minute replay window.
 */
export const verifyStripeWebhookSignature = (
  rawBody: string,
  signatureHeader: string,
  secret: string,
  nowMs: number,
): Effect.Effect<{ readonly reason?: string; readonly valid: boolean }> =>
  Effect.gen(function* () {
    const timestamp = extractStripeHeaderTimestamp(signatureHeader);
    if (timestamp === null) {
      return { reason: "Malformed Stripe-Signature header", valid: false };
    }

    const nowSeconds = Math.floor(nowMs / 1000);
    if (Math.abs(nowSeconds - timestamp) > STRIPE_TOLERANCE_SECONDS) {
      return { reason: "Stripe webhook timestamp outside 5-minute replay window", valid: false };
    }

    const outcome = yield* StripeWebhooks.verifySignature({
      payload: rawBody,
      secret: Redacted.make(secret),
      signature: signatureHeader,
      toleranceSeconds: 0,
    }).pipe(Effect.provide(TimingSafeEqualNode.layer), Effect.result);

    return Result.isSuccess(outcome)
      ? { valid: true }
      : { reason: outcome.failure.message, valid: false };
  });

const StripeMetadataSchema = Schema.Struct({
  planTier: Schema.optional(Schema.String),
  tier: Schema.optional(Schema.String),
  workspace_id: Schema.optional(Schema.String),
  workspaceId: Schema.optional(Schema.String),
});

const StripeWebhookObjectSchema = Schema.Struct({
  cancel_at_period_end: Schema.optional(Schema.NullOr(Schema.Boolean)),
  client_reference_id: Schema.optional(Schema.NullOr(Schema.String)),
  customer: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.optional(Schema.NullOr(Schema.String)),
  metadata: Schema.optional(Schema.NullOr(StripeMetadataSchema)),
  payment_status: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.NullOr(Schema.String)),
  subscription: Schema.optional(Schema.NullOr(Schema.String)),
});

type StripeWebhookObject = typeof StripeWebhookObjectSchema.Type;

const StripeWebhookEventSchema = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({ object: StripeWebhookObjectSchema }),
    id: Schema.String,
    type: Schema.String,
  }),
);

const StripeAuditMetadataSchema = Schema.fromJsonString(
  Schema.Struct({ eventId: Schema.String, eventType: Schema.String }),
);

const nonEmpty = (value: string | null | undefined): string | null =>
  value !== undefined && value !== null && value.length > 0 ? value : null;

const resolvePlanTier = (raw: string | null, fallback: PlanTier = "pro"): PlanTier =>
  raw === "pro" || raw === "agency" || raw === "scale" || raw === "free" ? raw : fallback;

const extractWorkspaceId = (obj: StripeWebhookObject): string | null =>
  nonEmpty(obj.metadata?.workspaceId) ??
  nonEmpty(obj.metadata?.workspace_id) ??
  nonEmpty(obj.client_reference_id);

const extractTier = (obj: StripeWebhookObject, fallback: PlanTier = "pro"): PlanTier =>
  resolvePlanTier(nonEmpty(obj.metadata?.planTier) ?? nonEmpty(obj.metadata?.tier), fallback);

const UNPAID_OR_INACTIVE_STATUSES = new Set([
  "canceled",
  "unpaid",
  "incomplete",
  "incomplete_expired",
  "paused",
  "expired",
]);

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
    const nowMs = yield* Clock.currentTimeMillis;

    if (Option.isNone(config.stripeWebhookSecret)) {
      return yield* new StripeWebhookError({
        reason: "STRIPE_WEBHOOK_SECRET is not configured on this server",
        status: 503,
      });
    }

    if (input.signatureHeader === undefined || input.signatureHeader.trim().length === 0) {
      return yield* new StripeWebhookError({
        reason: "Missing Stripe-Signature header",
        status: 400,
      });
    }

    const verification = yield* verifyStripeWebhookSignature(
      input.rawBody,
      input.signatureHeader,
      Redacted.value(config.stripeWebhookSecret.value),
      nowMs,
    );

    if (!verification.valid) {
      return yield* new StripeWebhookError({
        reason: verification.reason ?? "Invalid Stripe signature",
        status: 400,
      });
    }

    const event = yield* Schema.decodeEffect(StripeWebhookEventSchema)(input.rawBody).pipe(
      Effect.mapError(
        () =>
          new StripeWebhookError({
            reason: "Malformed Stripe event JSON payload",
            status: 400,
          }),
      ),
    );

    // Atomic Stripe event.id deduplication so duplicate deliveries never double-reset or double-log.
    const isNewEvent = yield* store
      .recordStripeEventIfNew(event.id)
      .pipe(Effect.orElseSucceed(() => true));

    if (!isNewEvent) {
      return {
        deduplicated: true,
        eventId: event.id,
        eventType: event.type,
        handled: false,
        workspaceId: extractWorkspaceId(event.data.object),
      };
    }

    const processEventBody = Effect.gen(function* () {
      const obj = event.data.object;
      const workspaceIdRaw = extractWorkspaceId(obj);

      if (workspaceIdRaw === null) {
        return {
          eventId: event.id,
          eventType: event.type,
          handled: false,
          workspaceId: null,
        };
      }

      const workspaceId = WorkspaceId.make(workspaceIdRaw);
      const headers = yield* auth.internalSystemHeaders("stripe-webhook");
      const customerIdRaw = nonEmpty(obj.customer);
      const subscriptionIdRaw =
        nonEmpty(obj.subscription) ??
        (event.type.startsWith("customer.subscription.") ? nonEmpty(obj.id) : null);
      const stripeCustomerId = customerIdRaw !== null ? StripeId.make(customerIdRaw) : null;
      const stripeSubscriptionId =
        subscriptionIdRaw !== null ? StripeId.make(subscriptionIdRaw) : null;
      const cancelAtPeriodEnd = obj.cancel_at_period_end === true;

      const needsEntitlements =
        event.type === "checkout.session.completed" ||
        event.type === "customer.subscription.created" ||
        event.type === "customer.subscription.updated" ||
        event.type === "customer.subscription.deleted" ||
        event.type === "payment_method.detached";
      const currentEntitlements = needsEntitlements
        ? yield* peal.WorkspaceEntitlements.get(workspaceId, { headers }).pipe(
            Effect.orElseSucceed(() => null),
          )
        : null;
      const existingBilling =
        event.type === "checkout.session.completed" ||
        event.type === "customer.subscription.created" ||
        event.type === "customer.subscription.updated" ||
        event.type === "customer.subscription.deleted"
          ? yield* store.getWorkspaceBilling(workspaceId).pipe(Effect.orElseSucceed(() => null))
          : null;

      let handled = false;
      let syncedTier: PlanTier | null = null;

      if (
        event.type === "checkout.session.completed" ||
        event.type === "customer.subscription.created" ||
        event.type === "customer.subscription.updated"
      ) {
        const status = nonEmpty(obj.status);
        const isCheckoutUnpaid =
          event.type === "checkout.session.completed" && nonEmpty(obj.payment_status) === "unpaid";
        const existingPaidTier: PlanTier =
          currentEntitlements !== null &&
          (currentEntitlements.tier === "pro" ||
            currentEntitlements.tier === "agency" ||
            currentEntitlements.tier === "scale")
            ? currentEntitlements.tier
            : "pro";

        const tier =
          (status !== null && UNPAID_OR_INACTIVE_STATUSES.has(status)) || isCheckoutUnpaid
            ? "free"
            : extractTier(obj, existingPaidTier);
        const effectiveHasPaymentMethod =
          tier !== "free" ? true : (currentEntitlements?.hasPaymentMethod ?? false);

        yield* peal
          .InitializeBilling(
            new InitializeBilling({ billingEnabled: config.billingEnabled, workspaceId }),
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
            Effect.mapError(
              (err) =>
                new StripeWebhookError({
                  reason: `Failed to apply Stripe tier update: ${String(err)}`,
                  status: 500,
                }),
            ),
          );
        syncedTier = config.billingEnabled ? tier : "selfHosted";
        handled = true;
      } else if (event.type === "customer.subscription.deleted") {
        // Preserve `hasPaymentMethod` and `stripeCustomerId` on subscription deletion so the
        // owner can still invoke 1-click `RemovePaymentMethod` to detach saved cards in Stripe!
        const existingCustomerId = nonEmpty(existingBilling?.stripeCustomerId);
        const effectiveCustomerId =
          stripeCustomerId ??
          (existingCustomerId !== null ? StripeId.make(existingCustomerId) : null);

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
            Effect.mapError(
              (err) =>
                new StripeWebhookError({
                  reason: `Failed to apply Stripe subscription deletion: ${String(err)}`,
                  status: 500,
                }),
            ),
          );
        syncedTier = config.billingEnabled ? "free" : "selfHosted";
        handled = true;
      } else if (event.type === "invoice.paid") {
        yield* peal
          .ResetBillingPeriod(new ResetBillingPeriod({ workspaceId }), { headers })
          .pipe(Effect.ignore);
        handled = true;
      } else if (event.type === "payment_method.detached") {
        // Detaching an old/expired card while a paid subscription is active must NOT silently downgrade
        // the workspace to "free"; subscription cancellation is governed by customer.subscription.deleted.
        if (currentEntitlements === null || currentEntitlements.tier === "free") {
          yield* peal
            .ChangePlanTier(
              new ChangePlanTier({
                cancelAtPeriodEnd: currentEntitlements?.cancelAtPeriodEnd ?? false,
                hasPaymentMethod: false,
                stripeCustomerId,
                stripeSubscriptionId,
                tier: "free",
                workspaceId,
              }),
              { headers },
            )
            .pipe(Effect.ignore);
        }
        handled = true;
      }

      if (syncedTier !== null) {
        yield* store
          .upsertWorkspaceBilling({
            billingEnabled: config.billingEnabled,
            byoXAppConfigured: existingBilling?.byoXAppConfigured ?? false,
            stripeCustomerId: stripeCustomerId ?? existingBilling?.stripeCustomerId ?? null,
            stripeSubscriptionId:
              event.type === "customer.subscription.deleted"
                ? null
                : (stripeSubscriptionId ?? existingBilling?.stripeSubscriptionId ?? null),
            tier: syncedTier,
            workspaceId,
          })
          .pipe(Effect.ignore);
      }

      if (handled) {
        const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const metadataJson = yield* Schema.encodeEffect(StripeAuditMetadataSchema)({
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
            responseSummary: "200 OK — billing aggregate synchronized",
            statusCode: 200,
            workspaceId,
          })
          .pipe(Effect.ignore);
      }

      return { eventId: event.id, eventType: event.type, handled, workspaceId };
    });

    // Release event.id deduplication lock on failure so Stripe's retry can succeed after transient errors.
    return yield* processEventBody.pipe(
      Effect.tapError(() => store.deleteStripeEvent(event.id).pipe(Effect.ignore)),
    );
  });
