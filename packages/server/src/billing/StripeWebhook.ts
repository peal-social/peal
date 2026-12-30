import type { StripeOpContext } from "@distilled.cloud/stripe";
import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import { GetCharge, GetSubscription } from "@distilled.cloud/stripe/stripe";
import {
  ChangePlanTier,
  InitializeBilling,
  PealApi,
  ResetBillingPeriod,
  StripeId,
} from "@peal/domain";
import { SingleEmailAddress } from "@peal/shared/EmailAddress";
import { WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { planRateCard } from "@peal/shared/Pricing";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { AdvisoryLockError } from "../auth/AdvisoryLock.ts";
import { withAdvisoryLock } from "../auth/AdvisoryLock.ts";
import { AuthService } from "../auth/AuthService.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { timingSafeEqualHex } from "../shared/ServerHelpers.ts";
import { PostHogService } from "../telemetry/PostHogService.ts";
import { contractConfirmationEmailRetryJobId } from "../workers/JobIds.ts";
import { scheduleContractConfirmationEmailRetry } from "../workers/WithdrawalEmailWorker.ts";
import { undoExtraStripeSubscription } from "./StripeRefund.ts";
import {
  idOf,
  isStripeAlreadyGoneError,
  isTerminalSubscriptionStatus,
  readStripeInvoiceStanding,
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

/** Well below the size of the database pool, which the work done under these locks also needs. */
const stripeLockConnections = Semaphore.makeUnsafe(4);

/**
 * Runs one billing change at a time for each workspace, also while two servers overlap during a
 * deploy. The lock is in the database, so callers provide the `SqlClient` their route was built with.
 */
export const withWorkspaceStripeLock = <A, E, R>(
  workspaceId: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, AdvisoryLockError | E, R> =>
  withAdvisoryLock(`workspace-stripe:${workspaceId}`, effect, {
    connections: stripeLockConnections,
  });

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
  { secret, timestampSeconds }: { readonly secret: string; readonly timestampSeconds: number },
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
  {
    signatureHeader,
    secret,
    nowMs,
  }: { readonly signatureHeader: string; readonly secret: string; readonly nowMs: number },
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

    if (timestamp === null || Array.isReadonlyArrayEmpty(candidates)) {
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
  current_period_end: Schema.optional(Schema.NullOr(Schema.Finite)),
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

const StripeCheckoutTaxIdSchema = Schema.Struct({
  type: Schema.optional(Schema.NullOr(Schema.String)),
  value: Schema.optional(Schema.NullOr(Schema.String)),
});

const StripeDisputeChargeObjectSchema = Schema.Struct({
  customer: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.optional(Schema.NullOr(Schema.String)),
  metadata: Schema.optional(Schema.NullOr(StripeMetadataSchema)),
});

const StripeWebhookObjectSchema = Schema.Struct({
  amount: Schema.optional(Schema.NullOr(Schema.Finite)),
  amount_due: Schema.optional(Schema.NullOr(Schema.Finite)),
  amount_refunded: Schema.optional(Schema.NullOr(Schema.Finite)),
  attempt_count: Schema.optional(Schema.NullOr(Schema.Finite)),
  cancel_at: Schema.optional(Schema.NullOr(Schema.Finite)),
  cancel_at_period_end: Schema.optional(Schema.NullOr(Schema.Boolean)),
  charge: Schema.optional(
    Schema.NullOr(Schema.Union([Schema.String, StripeDisputeChargeObjectSchema])),
  ),
  client_reference_id: Schema.optional(Schema.NullOr(Schema.String)),
  currency: Schema.optional(Schema.NullOr(Schema.String)),
  current_period_end: Schema.optional(Schema.NullOr(Schema.Finite)),
  customer: Schema.optional(Schema.NullOr(Schema.String)),
  customer_details: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        email: Schema.optional(Schema.NullOr(Schema.String)),
        tax_ids: Schema.optional(Schema.NullOr(Schema.Array(StripeCheckoutTaxIdSchema))),
      }),
    ),
  ),
  customer_email: Schema.optional(Schema.NullOr(Schema.String)),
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

const StripeWebhookPreviousAttributesSchema = Schema.Struct({
  cancel_at_period_end: Schema.optional(Schema.NullOr(Schema.Boolean)),
});

const StripeWebhookEventSchema = Schema.fromJsonString(
  Schema.Struct({
    created: Schema.optional(Schema.Finite),
    data: Schema.Struct({
      object: StripeWebhookObjectSchema,
      previous_attributes: Schema.optional(Schema.NullOr(StripeWebhookPreviousAttributesSchema)),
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

const extractWorkspaceIdFromMetadata = (
  metadata: typeof StripeMetadataSchema.Type | null | undefined,
): string | null => nonEmpty(metadata?.workspaceId) ?? nonEmpty(metadata?.workspace_id);

const extractWorkspaceId = (obj: StripeWebhookObject): string | null =>
  extractWorkspaceIdFromMetadata(obj.metadata) ??
  extractWorkspaceIdFromMetadata(obj.parent?.subscription_details?.metadata) ??
  extractWorkspaceIdFromMetadata(obj.subscription_details?.metadata) ??
  (obj.charge !== null && obj.charge !== undefined && !Predicate.isString(obj.charge)
    ? extractWorkspaceIdFromMetadata(obj.charge.metadata)
    : null) ??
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
 * Recognized business / VAT / GST / corporate tax ID types in Stripe's `TaxIdType` enum.
 * Explicitly excludes personal/individual tax numbers (such as `it_cf` / `it_codice_fiscale`,
 * `br_cpf`, `fr_spi`, `is_kt`, `pt_nif`, `hr_oib`, `unknown`, and ambiguous generic `*_tin`) so
 * consumers who enter a personal tax ID at checkout never lose their statutory 14-day withdrawal
 * button (French Consumer Code Art. L221-18).
 */
export const BUSINESS_TAX_ID_TYPES: ReadonlySet<string> = new Set([
  "ad_nrt",
  "ae_trn",
  "au_abn",
  "au_acn",
  "au_arn",
  "bd_bin",
  "bg_uic",
  "bh_vat",
  "br_cnpj",
  "bw_vat",
  "ca_bn",
  "ca_gst_hst",
  "ca_pst_bc",
  "ca_pst_mb",
  "ca_pst_sk",
  "ca_qst",
  "ch_uid",
  "ch_vat",
  "ci_vat",
  "cz_dic",
  "de_stn",
  "es_cif",
  "eu_oss_vat",
  "eu_vat",
  "fo_vat",
  "fr_siren",
  "fr_siret",
  "gb_vat",
  "ge_vat",
  "hk_br",
  "il_vat",
  "in_gst",
  "is_vat",
  "jp_cn",
  "jp_rn",
  "jp_trn",
  "kr_brn",
  "kz_bin",
  "li_uid",
  "li_vat",
  "lk_vat",
  "ma_vat",
  "md_vat",
  "me_pib",
  "mk_vat",
  "mu_vat",
  "mx_rfc",
  "my_frp",
  "my_sst",
  "no_vat",
  "no_voec",
  "nz_bn",
  "nz_gst",
  "om_vat",
  "rs_pib",
  "sa_vat",
  "sg_gst",
  "sg_uen",
  "sm_coe",
  "sn_ninea",
  "th_vat",
  "tt_vat",
  "tw_vat",
  "tz_vat",
  "ua_vat",
  "us_ein",
  "uz_vat",
  "za_vat",
]);

/**
 * Whether the plan was bought as a business, or `undefined` when the event doesn't say. Only a
 * recognized business tax ID given at checkout counts: a wrong "yes" would hide a consumer's legal
 * right to withdraw. The end of a plan clears it, so it never carries over to the next purchase.
 */
const boughtAsBusinessFrom = (type: string, obj: StripeWebhookObject): boolean | undefined => {
  if (type === "checkout.session.completed") {
    const taxIds = obj.customer_details?.tax_ids ?? [];

    return taxIds.some(
      (taxId) =>
        nonEmpty(taxId.type) !== null &&
        BUSINESS_TAX_ID_TYPES.has(taxId.type ?? "") &&
        nonEmpty(taxId.value) !== null,
    );
  }

  return type === "customer.subscription.deleted" ? false : undefined;
};

const customerIdFromChargeField = (charge: StripeWebhookObject["charge"]): string | null =>
  charge !== null && charge !== undefined && !Predicate.isString(charge)
    ? nonEmpty(charge.customer)
    : null;

const resolveDisputeChargeContext = (
  obj: StripeWebhookObject,
  callStripe: (<A, E>(request: Effect.Effect<A, E, StripeOpContext>) => Effect.Effect<A, E>) | null,
): Effect.Effect<{ readonly customerId: string | null; readonly workspaceId: string | null }> => {
  if (!Predicate.isString(obj.charge) || obj.charge.length === 0 || callStripe === null) {
    return Effect.succeed({ customerId: null, workspaceId: null });
  }

  return callStripe(GetCharge({ charge: obj.charge })).pipe(
    Effect.map((fetchedCharge) => ({
      customerId: idOf(fetchedCharge.customer),
      workspaceId:
        nonEmpty(fetchedCharge.metadata?.["workspaceId"]) ??
        nonEmpty(fetchedCharge.metadata?.["workspace_id"]),
    })),
    Effect.orElseSucceed(() => ({ customerId: null, workspaceId: null })),
  );
};

interface CancellationConfirmationPayload {
  readonly effectiveEndAtIso: string | null;
  readonly planTier: PlanTier;
  readonly subscriptionId: string;
}

const sendCancellationConfirmationEmails = (input: {
  readonly appUrl: string;
  readonly confirmation: CancellationConfirmationPayload;
  readonly headers: Headers.Headers;
  readonly mailer: Mailer["Service"];
  readonly peal: typeof PealApi.Client.Service;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const ownerEmails = yield* input.store
      .listOwnerEmails(input.workspaceId)
      .pipe(Effect.orElseSucceed(() => []));
    const membersView = yield* input.peal.WorkspaceMembers.get(input.workspaceId, {
      headers: input.headers,
    }).pipe(Effect.orElseSucceed(() => null));
    const workspaceName = nonEmpty(membersView?.name) ?? input.workspaceId;
    const appOrigin = input.appUrl.replace(/\/+$/u, "");
    const settingsUrl = `${appOrigin}/${encodeURIComponent(input.workspaceId)}/settings/billing`;
    const uniqueOwners = globalThis.Array.from(
      new Set(ownerEmails.map((email) => email.trim()).filter((email) => email.length > 0)),
    );

    yield* Effect.forEach(
      uniqueOwners,
      (ownerEmail) =>
        input.mailer
          .send({
            email: {
              effectiveEndAtIso: input.confirmation.effectiveEndAtIso,
              kind: "subscriptionCancellationConfirmed",
              planTier: input.confirmation.planTier,
              settingsUrl,
              subscriptionId: input.confirmation.subscriptionId,
              workspaceName,
            },
            idempotencyKey: `cancel-confirm:${input.workspaceId}:${input.confirmation.subscriptionId}:${input.confirmation.effectiveEndAtIso ?? "period-end"}:${ownerEmail.toLowerCase()}`,
            to: ownerEmail,
          })
          .pipe(
            Effect.retry({
              schedule: Schedule.exponential(Duration.millis(100), 2),
              times: 2,
            }),
            Effect.catch((error) =>
              Effect.logWarning(
                "Failed to deliver subscription cancellation confirmation email",
              ).pipe(
                Effect.annotateLogs({
                  error: error.reason,
                  subscriptionId: input.confirmation.subscriptionId,
                  workspaceId: input.workspaceId,
                }),
              ),
            ),
          ),
      { concurrency: 2, discard: true },
    );
  });

const isSingleEmailAddress = Schema.is(SingleEmailAddress);

type PaidPlanTier = "pro" | "agency" | "scale";

const isPaidPlanTier = (tier: PlanTier | null): tier is PaidPlanTier =>
  tier === "pro" || tier === "agency" || tier === "scale";

const PLAN_TIER_LABELS: Readonly<Record<PaidPlanTier, string>> = {
  agency: "Agency",
  pro: "Pro",
  scale: "Scale",
};

const formatMonthlyPriceForContractEmail = (tier: PaidPlanTier): string => {
  const plan = planRateCard[tier];
  const base = `$${(plan.monthlyPriceUsdCents / 100).toFixed(2)} USD/month`;

  return plan.extraSocialAccountUsdCents !== null && plan.includedSocialAccounts !== null
    ? `${base} (plus $${(plan.extraSocialAccountUsdCents / 100).toFixed(2)} USD/month per connected social account above ${String(plan.includedSocialAccounts)})`
    : base;
};

const resolveContractConfirmationRecipient = (input: {
  readonly obj: StripeWebhookObject;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    const directCandidates = [input.obj.customer_details?.email, input.obj.customer_email];
    for (const raw of directCandidates) {
      const trimmed = raw?.trim();
      if (trimmed !== undefined && trimmed.length > 0 && isSingleEmailAddress(trimmed)) {
        return trimmed;
      }
    }

    const ownerEmails = yield* input.store
      .listOwnerEmails(input.workspaceId)
      .pipe(Effect.orElseSucceed(() => []));

    for (const candidate of ownerEmails) {
      const trimmed = candidate.trim();
      if (trimmed.length > 0 && isSingleEmailAddress(trimmed)) {
        return trimmed;
      }
    }

    return null;
  });

const enqueueContractConfirmationRetryWithWarning = (input: {
  readonly idempotencyKey: string;
  readonly monthlyPriceUsd: string;
  readonly planTier: string;
  readonly recipientEmail: string;
  readonly settingsUrl: string;
  readonly startedAtIso: string;
  readonly store: OperationalStore["Service"];
  readonly subscriptionId: string;
  readonly workspaceId: WorkspaceId;
  readonly workspaceName: string;
}): Effect.Effect<void> =>
  scheduleContractConfirmationEmailRetry(input.store, {
    idempotencyKey: input.idempotencyKey,
    monthlyPriceUsd: input.monthlyPriceUsd,
    planTier: input.planTier,
    recipientEmail: input.recipientEmail,
    settingsUrl: input.settingsUrl,
    startedAtIso: input.startedAtIso,
    subscriptionId: input.subscriptionId,
    workspaceId: input.workspaceId,
    workspaceName: input.workspaceName,
  }).pipe(
    Effect.catch((scheduleErr) =>
      Effect.logWarning(
        "Failed to enqueue durable retry for subscription contract confirmation email",
      ).pipe(
        Effect.annotateLogs({
          error: scheduleErr.reason,
          subscriptionId: input.subscriptionId,
          workspaceId: input.workspaceId,
        }),
      ),
    ),
  );

const ContractConfirmationDeliveredAuditSchema = Schema.fromJsonString(
  Schema.Struct({
    attempt: Schema.Finite,
    recipientEmail: Schema.String,
    startedAtIso: Schema.String,
    subscriptionId: Schema.String,
  }),
);

const hasExistingContractConfirmation = (input: {
  readonly store: OperationalStore["Service"];
  readonly subscriptionId: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const existingJob = yield* input.store
      .getJob(contractConfirmationEmailRetryJobId(input.workspaceId, input.subscriptionId))
      .pipe(Effect.orElseSucceed(() => null));
    if (existingJob !== null) {
      return true;
    }

    const recentAudits = yield* input.store
      .listAuditEventsByAction(input.workspaceId, ["billing.contract_confirmation_email_delivered"])
      .pipe(Effect.orElseSucceed(() => []));

    return recentAudits.some((event) =>
      event.id.startsWith(`aud_ctr_mail_${input.subscriptionId}_`),
    );
  });

const sendContractConfirmationEmail = (input: {
  readonly config: ServerConfigValues;
  readonly eventCreatedSec: number | undefined;
  readonly headers: Headers.Headers;
  readonly maybeMailer: Option.Option<Mailer["Service"]>;
  readonly nowMs: number;
  readonly obj: StripeWebhookObject;
  readonly peal: typeof PealApi.Client.Service;
  readonly store: OperationalStore["Service"];
  readonly subscriptionId: string;
  readonly tier: PaidPlanTier;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const alreadyConfirmed = yield* hasExistingContractConfirmation({
      store: input.store,
      subscriptionId: input.subscriptionId,
      workspaceId: input.workspaceId,
    });
    if (alreadyConfirmed) {
      return;
    }

    const recipient = yield* resolveContractConfirmationRecipient({
      obj: input.obj,
      store: input.store,
      workspaceId: input.workspaceId,
    });

    if (recipient === null) {
      yield* Effect.logWarning(
        "Skipping subscription contract confirmation email because no recipient email was available",
      ).pipe(
        Effect.annotateLogs({
          subscriptionId: input.subscriptionId,
          workspaceId: input.workspaceId,
        }),
      );

      return;
    }

    const workspace = yield* input.peal.WorkspaceMembers.get(input.workspaceId, {
      headers: input.headers,
    }).pipe(Effect.orElseSucceed(() => null));
    const workspaceName = nonEmpty(workspace?.name) ?? input.workspaceId;
    const appOrigin = input.config.appUrl.replace(/\/+$/u, "");
    const startedAtMs =
      input.eventCreatedSec !== undefined ? input.eventCreatedSec * 1000 : input.nowMs;
    const startedAtIso = DateTime.formatIso(DateTime.makeUnsafe(startedAtMs));
    const monthlyPriceUsd = formatMonthlyPriceForContractEmail(input.tier);
    const planTier = PLAN_TIER_LABELS[input.tier];
    const settingsUrl = `${appOrigin}/${encodeURIComponent(input.workspaceId)}/settings/billing`;
    const idempotencyKey = `contract-confirmed:${input.subscriptionId}`;

    const retryInput = {
      idempotencyKey,
      monthlyPriceUsd,
      planTier,
      recipientEmail: recipient,
      settingsUrl,
      startedAtIso,
      store: input.store,
      subscriptionId: input.subscriptionId,
      workspaceId: input.workspaceId,
      workspaceName,
    };

    if (Option.isNone(input.maybeMailer)) {
      yield* Effect.logWarning(
        "Mailer unavailable during subscription contract confirmation; scheduling durable retry",
      ).pipe(
        Effect.annotateLogs({
          subscriptionId: input.subscriptionId,
          workspaceId: input.workspaceId,
        }),
      );
      yield* enqueueContractConfirmationRetryWithWarning(retryInput);

      return;
    }

    yield* input.maybeMailer.value
      .send({
        email: {
          kind: "subscriptionContractConfirmed",
          monthlyPriceUsd,
          planTier,
          settingsUrl,
          startedAtIso,
          subscriptionId: input.subscriptionId,
          workspaceName,
        },
        idempotencyKey,
        to: recipient,
      })
      .pipe(
        Effect.andThen(
          Schema.encodeEffect(ContractConfirmationDeliveredAuditSchema)({
            attempt: 0,
            recipientEmail: recipient,
            startedAtIso,
            subscriptionId: input.subscriptionId,
          }).pipe(
            Effect.orElseSucceed(() => "{}"),
            Effect.flatMap((metadataJson) =>
              input.store.recordAuditEvent({
                action: "billing.contract_confirmation_email_delivered",
                actorId: "system:stripe",
                actorKind: "system",
                actorLabel: "Stripe Billing Webhook",
                category: "workspace",
                createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(input.nowMs)),
                id: `aud_ctr_mail_${input.subscriptionId}_0`,
                ipAddress: "stripe-webhook",
                metadataJson,
                targetId: input.workspaceId,
                workspaceId: input.workspaceId,
              }),
            ),
            Effect.ignore,
          ),
        ),
        Effect.catch((error) =>
          Effect.logWarning(
            "Failed to deliver subscription contract confirmation email; scheduling durable retry",
          ).pipe(
            Effect.annotateLogs({
              error: error.reason,
              subscriptionId: input.subscriptionId,
              workspaceId: input.workspaceId,
            }),
            Effect.andThen(enqueueContractConfirmationRetryWithWarning(retryInput)),
          ),
        ),
      );
  });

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
    const maybeMailer = yield* Effect.serviceOption(Mailer);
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

    const verification = yield* verifyStripeWebhookSignature(input.rawBody, {
      signatureHeader: input.signatureHeader,
      secret: Redacted.value(config.stripeWebhookSecret.value),
      nowMs,
    });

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
    const processOnce =
      (resolvedWorkspaceId: string | null) =>
      <E, R>(
        process: Effect.Effect<StripeWebhookOutcome, E, R>,
      ): Effect.Effect<StripeWebhookOutcome, E | StripeWebhookError, R> =>
        Effect.gen(function* () {
          const isProcessed = yield* store
            .hasStripeEvent(event.id)
            .pipe(
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "dedupe",
                  `Failed to look up the Stripe event: ${error.reason}`,
                ),
              ),
            );
          if (isProcessed) {
            return {
              deduplicated: true,
              eventId: event.id,
              eventType: event.type,
              handled: false,
              workspaceId: resolvedWorkspaceId,
            };
          }

          const outcome = yield* process;
          yield* store
            .recordStripeEvent(event.id)
            .pipe(
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "dedupe",
                  `Failed to record the processed Stripe event: ${error.reason}`,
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
          // The Axiom monitor for disputes matches this text. See `telemetry.stack.ts`.
          Effect.logWarning(`Stripe billing alert webhook received: ${event.type}`).pipe(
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

    const resolveWorkspaceIdFromObject = (
      obj: StripeWebhookObject,
    ): Effect.Effect<string | null, StripeWebhookError> =>
      Effect.gen(function* () {
        const directWorkspaceId = extractWorkspaceId(obj);
        if (directWorkspaceId !== null) {
          return directWorkspaceId;
        }

        let customerId = nonEmpty(obj.customer) ?? customerIdFromChargeField(obj.charge);

        // `charge.dispute.created` payloads carry a `charge` ID without a top-level `customer`.
        if (customerId === null && event.type === "charge.dispute.created") {
          const resolved = yield* resolveDisputeChargeContext(obj, callStripe);
          if (resolved.workspaceId !== null) {
            return resolved.workspaceId;
          }
          customerId = resolved.customerId;
        }

        if (customerId === null) {
          return null;
        }

        return yield* store.findWorkspaceBillingByCustomerId(customerId).pipe(
          Effect.map((billing) => billing?.workspaceId ?? null),
          Effect.catch((error) =>
            failStripeWebhook(
              500,
              "billing_store",
              `Failed to look up workspace billing by Stripe customer ID: ${error.reason}`,
            ),
          ),
        );
      });

    const oneAtATime = <A, R>(
      workspaceId: string,
      change: Effect.Effect<A, StripeWebhookError, R>,
    ): Effect.Effect<A, StripeWebhookError, R> =>
      withWorkspaceStripeLock(workspaceId, change).pipe(
        Effect.catchTag("AdvisoryLockError", ({ reason }) =>
          // Stripe sends the event again.
          failStripeWebhook(503, "billing_store", `Failed to lock workspace billing: ${reason}`),
        ),
      );

    const processEvent = Effect.gen(function* () {
      const obj = event.data.object;
      const workspaceIdRaw = yield* resolveWorkspaceIdFromObject(obj);

      if (workspaceIdRaw === null) {
        return yield* processOnce(null)(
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

      return yield* oneAtATime(
        workspaceId,
        Effect.gen(function* () {
          const existingBilling = yield* store
            .getWorkspaceBilling(workspaceId)
            .pipe(
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "billing_store",
                  `Failed to read workspace billing snapshot: ${error.reason}`,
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
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "stripe_fetch",
                  `Failed to fetch authoritative Stripe subscription ${subscriptionId}: ${String(error)}`,
                ),
              ),
            );

          const undoExtraSubscription = (
            call: NonNullable<typeof callStripe>,
            subscriptionId: string,
          ) =>
            call(undoExtraStripeSubscription({ subscriptionId, workspaceId })).pipe(
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "stripe_fetch",
                  `Failed to refund the extra Stripe subscription ${subscriptionId}: ${String(error)}`,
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
            // An out-of-order checkout.session.completed arriving after customer.subscription.updated
            // still needs to deliver the Art. L221-13 contract confirmation email for the active subscription.
            if (
              event.type === "checkout.session.completed" &&
              config.billingEnabled &&
              nonEmpty(obj.payment_status) !== "unpaid" &&
              subscriptionIdRaw !== null &&
              existingBilling.stripeSubscriptionId === subscriptionIdRaw &&
              isPaidPlanTier(existingBilling.tier)
            ) {
              const staleHeaders = yield* auth.internalSystemHeaders("stripe-webhook");
              yield* sendContractConfirmationEmail({
                config,
                eventCreatedSec: event.created,
                headers: staleHeaders,
                maybeMailer,
                nowMs,
                obj,
                peal,
                store,
                subscriptionId: subscriptionIdRaw,
                tier: existingBilling.tier,
                workspaceId,
              });
            }

            return {
              eventId: event.id,
              eventType: event.type,
              handled: false,
              workspaceId,
            };
          }

          const headers = yield* auth.internalSystemHeaders("stripe-webhook");

          // Stripe can report an invoice of an erased workspace after its data is gone. Recording that
          // event would store new rows for a workspace that must stay erased.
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
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "stripe_fetch",
                  `Failed to fetch the invoices of Stripe subscription ${subscriptionId}: ${String(error)}`,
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
              | "paymentOverdue"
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
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "domain_sync",
                  `Failed to apply Stripe tier update: ${String(error)}`,
                ),
              ),
            );

          let handled = false;
          let syncedTier: PlanTier | null = null;
          let initialPaidGrantFromInvoice = false;
          let initialPaidGrantStartedSec: number | undefined = undefined;
          let emittedFunnelEvent: "plan_upgraded" | "plan_canceled" | null = null;
          let cancellationConfirmation: {
            readonly effectiveEndAtIso: string | null;
            readonly planTier: PlanTier;
            readonly subscriptionId: string;
          } | null = null;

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
            let effectivePeriodEndSec: number | null =
              obj.cancel_at ??
              obj.current_period_end ??
              obj.items?.data?.[0]?.current_period_end ??
              null;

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
                effectivePeriodEndSec =
                  liveSub.cancel_at ??
                  liveSub.items?.data?.[0]?.current_period_end ??
                  effectivePeriodEndSec;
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
              paymentOverdue: status === "past_due" && tier !== "free",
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
            const previousCancelAtPeriodEnd =
              event.data.previous_attributes?.cancel_at_period_end ?? undefined;
            const cancelScheduledTransition =
              event.type === "customer.subscription.updated" &&
              cancelAtPeriodEnd &&
              tier !== "free" &&
              tier !== "selfHosted" &&
              subscriptionIdRaw !== null &&
              (previousCancelAtPeriodEnd === false ||
                (previousCancelAtPeriodEnd === undefined &&
                  currentEntitlements?.cancelAtPeriodEnd !== true));
            if (cancelScheduledTransition) {
              cancellationConfirmation = {
                effectiveEndAtIso:
                  effectivePeriodEndSec !== null && effectivePeriodEndSec > 0
                    ? DateTime.formatIso(DateTime.makeUnsafe(effectivePeriodEndSec * 1000))
                    : null,
                planTier: tier,
                subscriptionId: subscriptionIdRaw,
              };
            }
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
                Effect.catch((error) =>
                  failStripeWebhook(
                    500,
                    "domain_sync",
                    `Failed to apply Stripe subscription deletion: ${String(error)}`,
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
                if (lowestRank < 0) {
                  initialPaidGrantFromInvoice = true;
                  initialPaidGrantStartedSec = Predicate.isNumber(liveSub.created)
                    ? liveSub.created
                    : event.created;
                }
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
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "domain_sync",
                  `Failed to read workspace entitlements for payment_method.detached: ${String(error)}`,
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
                  Effect.catch((error) =>
                    failStripeWebhook(
                      500,
                      "domain_sync",
                      `Failed to clear payment method on free workspace: ${String(error)}`,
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
              Effect.catch((error) =>
                failStripeWebhook(
                  500,
                  "billing_store",
                  `Failed to persist workspace billing snapshot: ${error.reason}`,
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

            if (cancellationConfirmation !== null && Option.isSome(maybeMailer)) {
              yield* sendCancellationConfirmationEmails({
                appUrl: config.appUrl,
                confirmation: cancellationConfirmation,
                headers,
                mailer: maybeMailer.value,
                peal,
                store,
                workspaceId,
              });
            }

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

            // French Consumer Code Art. L221-13: send durable-medium contract confirmation once
            // per subscription after paid checkout or initial delayed-payment settlement (free -> paid).
            const confirmedSubscriptionId =
              event.type === "invoice.paid"
                ? subscriptionIdRaw
                : (subscriptionIdRaw ?? nonEmpty(obj.id));
            const shouldConfirmContract =
              event.type === "checkout.session.completed" || initialPaidGrantFromInvoice;
            if (
              shouldConfirmContract &&
              config.billingEnabled &&
              isPaidPlanTier(syncedTier) &&
              confirmedSubscriptionId !== null
            ) {
              yield* sendContractConfirmationEmail({
                config,
                eventCreatedSec: initialPaidGrantFromInvoice
                  ? initialPaidGrantStartedSec
                  : event.created,
                headers,
                maybeMailer,
                nowMs,
                obj,
                peal,
                store,
                subscriptionId: confirmedSubscriptionId,
                tier: syncedTier,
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
        }).pipe(processOnce(workspaceId)),
      );
    });

    return yield* processEvent;
  });
