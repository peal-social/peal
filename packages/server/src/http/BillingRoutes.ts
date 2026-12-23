import type { StripeOpError } from "@distilled.cloud/stripe";
import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import type {
  CreateBillingPortalSessionRequestFlowData,
  InvoicePayment,
} from "@distilled.cloud/stripe/stripe";
import {
  CreateBillingPortalSession,
  CreateCheckoutSession,
  CreateRefund,
  DeleteSubscription,
  GetInvoicePayments,
  GetInvoices,
  GetRefunds,
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import { ChangePlanTier, PealApi, StripeId } from "@peal/domain";
import { SingleEmailAddress } from "@peal/shared/EmailAddress";
import { WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { planSubscriptionQuantity } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import {
  dropStripeBalance,
  isStripeAlreadyGoneError,
  readStripeInvoiceStanding,
} from "../billing/StripeSettlement.ts";
import { paidTierRank, tierFromPriceId } from "../billing/StripeWebhook.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { WorkspaceBillingSnapshot } from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import {
  randomTokenHex,
  readBoundedJsonBody,
  recordOwnerAudit,
  requireHumanOwnerActor,
  resolveSafeAppRedirectUrl,
} from "./HttpHelpers.ts";

const PaidPlanTierSchema = Schema.Literals(["pro", "agency", "scale"]);
type PaidPlanTier = typeof PaidPlanTierSchema.Type;

const CheckoutRequestSchema = Schema.Struct({
  cancelUrl: Schema.optional(Schema.String),
  successUrl: Schema.optional(Schema.String),
  tier: PaidPlanTierSchema,
});

const KeepAccountsRequestSchema = Schema.Struct({
  accountIds: Schema.Array(Schema.String.check(Schema.isMaxLength(128))).check(
    Schema.isMaxLength(1000),
  ),
});

const PortalRequestSchema = Schema.Struct({
  returnUrl: Schema.optional(Schema.String),
});

const WithdrawRequestSchema = Schema.Struct({
  consumerEmail: Schema.String,
  consumerName: Schema.String,
});

const WITHDRAWAL_CALENDAR_DAYS = 14;
const isSingleEmailAddress = Schema.is(SingleEmailAddress);
const PARIS_TZ = "Europe/Paris";

const parisDateFormatter = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  timeZone: PARIS_TZ,
  year: "numeric",
});

const parisDateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
  minute: "2-digit",
  month: "2-digit",
  second: "2-digit",
  timeZone: PARIS_TZ,
  year: "numeric",
});

const computeEasterSundayUtcDay = (year: number): number => {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;

  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
};

const isFrenchPublicHolidayUtcDay = (utcDayIndex: number): boolean => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(utcDayIndex * 86_400_000));
  const { day, month, year } = parts;

  const isFixed =
    (month === 1 && day === 1) ||
    (month === 5 && (day === 1 || day === 8)) ||
    (month === 7 && day === 14) ||
    (month === 8 && day === 15) ||
    (month === 11 && (day === 1 || day === 11)) ||
    (month === 12 && day === 25);
  if (isFixed) {
    return true;
  }

  const easterDay = computeEasterSundayUtcDay(year);

  return (
    utcDayIndex === easterDay + 1 ||
    utcDayIndex === easterDay + 39 ||
    utcDayIndex === easterDay + 50
  );
};

const parisWallClockOffsetMs = (utcMs: number): number => {
  const parts = parisDateTimeFormatter.formatToParts(utcMs);
  const pick = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  const asUtcMs = Date.UTC(
    pick("year"),
    pick("month") - 1,
    pick("day"),
    pick("hour"),
    pick("minute"),
    pick("second"),
  );

  return asUtcMs - Math.floor(utcMs / 1000) * 1000;
};

/**
 * Computes the exact statutory withdrawal deadline under French Consumer Code Art. L221-19
 * in `Europe/Paris`: day 0 (subscription date) does not count, the 14-day period ends at
 * 23:59:59.999 on day 14, and if day 14 falls on a Saturday, Sunday, or French public holiday
 * (Code du travail Art. L3133-1), it extends to the end of the next working day.
 */
export const computeFrenchWithdrawalDeadlineMs = (subscribedAtMs: number): number => {
  const parisDateStr = parisDateFormatter.format(subscribedAtMs);
  const [yStr, mStr, dStr] = parisDateStr.split("-");
  const startDayIndex = Math.floor(
    Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)) / 86_400_000,
  );
  let deadlineDayIndex = startDayIndex + WITHDRAWAL_CALENDAR_DAYS;

  while (true) {
    const dayOfWeek = DateTime.toPartsUtc(
      DateTime.makeUnsafe(deadlineDayIndex * 86_400_000),
    ).weekDay;
    if (dayOfWeek !== 0 && dayOfWeek !== 6 && !isFrenchPublicHolidayUtcDay(deadlineDayIndex)) {
      break;
    }
    deadlineDayIndex += 1;
  }

  const deadlineParts = DateTime.toPartsUtc(DateTime.makeUnsafe(deadlineDayIndex * 86_400_000));
  const naiveEndOfDayUtc = Date.UTC(
    deadlineParts.year,
    deadlineParts.month - 1,
    deadlineParts.day,
    23,
    59,
    59,
    999,
  );
  const offsetFirst = parisWallClockOffsetMs(naiveEndOfDayUtc);
  const refinedUtc = naiveEndOfDayUtc - offsetFirst;
  const offsetSecond = parisWallClockOffsetMs(refinedUtc);

  return naiveEndOfDayUtc - offsetSecond;
};

const isStripeAlreadyRefundedError = (error: StripeOpError): boolean => {
  if (error._tag === "InvalidRequestError" && error.code === "charge_already_refunded") {
    return true;
  }

  return String(error).toLowerCase().includes("already been refunded");
};

const extractStripeObjectId = (
  value: string | { readonly id: string } | null | undefined,
): string | null => {
  if (value === undefined || value === null) {
    return null;
  }
  if (Schema.is(Schema.String)(value)) {
    return value.length > 0 ? value : null;
  }

  return value.id.length > 0 ? value.id : null;
};

interface RefundTarget {
  readonly amountPaid: number;
  readonly kind: "charge" | "payment_intent";
  readonly ref: string;
}

const extractRefundTargets = (
  payments: readonly InvoicePayment[],
  fallbackInvoiceAmountPaid: number,
): readonly RefundTarget[] => {
  const seen = new Set<string>();
  const targets: RefundTarget[] = [];

  for (const item of payments) {
    if (item.status !== "paid") {
      continue;
    }

    const amountPaid = item.amount_paid ?? fallbackInvoiceAmountPaid;
    const pi = extractStripeObjectId(item.payment.payment_intent);
    if (pi !== null) {
      if (!seen.has(`pi:${pi}`)) {
        seen.add(`pi:${pi}`);
        targets.push({ amountPaid, kind: "payment_intent", ref: pi });
      }
      continue;
    }

    const ch = extractStripeObjectId(item.payment.charge);
    if (ch !== null && !seen.has(`ch:${ch}`)) {
      seen.add(`ch:${ch}`);
      targets.push({ amountPaid, kind: "charge", ref: ch });
    }
  }

  return targets;
};

const formatUsdCentsForEmail = (cents: number): string => `$${(cents / 100).toFixed(2)} USD`;

const requireStripeBillingOwner = (input: {
  readonly config: ServerConfigValues;
  readonly headers: Parameters<typeof requireHumanOwnerActor>[0];
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials> | null;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const owner = yield* requireHumanOwnerActor(input.headers, input.workspaceId);

    if (!input.config.billingEnabled) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Billing is disabled on this self-hosted Peal instance" },
          { status: 400 },
        ),
      );
    }

    if (input.stripeCredsLayer === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Stripe API key is not configured on this server" },
          { status: 503 },
        ),
      );
    }

    return { owner, stripeCredsLayer: input.stripeCredsLayer };
  });

const parseWithdrawalInput = (
  request: Parameters<typeof readBoundedJsonBody>[0],
): Effect.Effect<
  { readonly consumerEmail: string; readonly consumerName: string },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const body = yield* readBoundedJsonBody(request, WithdrawRequestSchema);
    const consumerName = body.consumerName.trim();
    const consumerEmail = body.consumerEmail.trim();

    if (consumerName.length === 0 || consumerName.length > 200) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Provide your full name (1–200 characters) to confirm withdrawal" },
          { status: 400 },
        ),
      );
    }

    if (!isSingleEmailAddress(consumerEmail)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Provide a valid email address to receive your withdrawal acknowledgment" },
          { status: 400 },
        ),
      );
    }

    return { consumerEmail, consumerName };
  });

const resolvePaidSubscriptionForWithdrawal = (
  billing: WorkspaceBillingSnapshot | null,
): {
  readonly billing: WorkspaceBillingSnapshot;
  readonly currentPlanTier: string;
  readonly existingSubscriptionId: string;
} | null => {
  const existingSubscriptionId = nonEmptyOrNull(billing?.stripeSubscriptionId);
  if (
    billing === null ||
    billing.tier === "free" ||
    billing.tier === "selfHosted" ||
    existingSubscriptionId === null
  ) {
    return null;
  }

  return { billing, currentPlanTier: billing.tier, existingSubscriptionId };
};

interface PendingWithdrawalRecord {
  readonly planTier: string;
  readonly referenceId: string;
  readonly requestedAtIso: string;
  readonly requestedAtMs: number;
  readonly subscriptionId: string;
}

const WithdrawalAuditMetaJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    planTier: Schema.optional(Schema.String),
    referenceId: Schema.optional(Schema.String),
    requestedAtIso: Schema.optional(Schema.String),
    subscriptionId: Schema.optional(Schema.String),
  }),
);

const WithdrawalDeclarationJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    consumerEmail: Schema.String,
    consumerName: Schema.String,
    planTier: Schema.String,
    referenceId: Schema.String,
    requestedAtIso: Schema.String,
    subscriptionId: Schema.String,
  }),
);

const decodeWithdrawalAuditMeta = (metadataJson: string) =>
  Option.getOrNull(Schema.decodeOption(WithdrawalAuditMetaJsonSchema)(metadataJson));

const collectCompletedWithdrawalRefs = (
  events: readonly { readonly action: string; readonly metadataJson: string }[],
): ReadonlySet<string> => {
  const completedRefs = new Set<string>();
  for (const ev of events) {
    if (ev.action !== "billing.contract_withdrawn") {
      continue;
    }
    const ref = decodeWithdrawalAuditMeta(ev.metadataJson)?.referenceId ?? "";
    if (ref.length > 0) {
      completedRefs.add(ref);
    }
  }

  return completedRefs;
};

const toPendingWithdrawalRecord = (
  ev: { readonly action: string; readonly createdAtIso: string; readonly metadataJson: string },
  completedRefs: ReadonlySet<string>,
): PendingWithdrawalRecord | null => {
  if (ev.action !== "billing.contract_withdrawal_requested") {
    return null;
  }
  const meta = decodeWithdrawalAuditMeta(ev.metadataJson);
  const referenceId = meta?.referenceId ?? "";
  const subscriptionId = meta?.subscriptionId ?? "";
  if (referenceId.length === 0 || subscriptionId.length === 0 || completedRefs.has(referenceId)) {
    return null;
  }
  const requestedAtIso = meta?.requestedAtIso ?? ev.createdAtIso;
  const parsedDt = Option.orElse(DateTime.make(requestedAtIso), () =>
    DateTime.make(ev.createdAtIso),
  );

  return {
    planTier: meta?.planTier ?? "pro",
    referenceId,
    requestedAtIso,
    requestedAtMs: Option.isSome(parsedDt) ? DateTime.toEpochMillis(parsedDt.value) : 0,
    subscriptionId,
  };
};

const findPendingWithdrawalRequest = (
  store: OperationalStore["Service"],
  workspaceId: string,
): Effect.Effect<PendingWithdrawalRecord | null, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const events = yield* store
      .listAuditEvents(workspaceId, 50)
      .pipe(
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to inspect pending withdrawal records: ${err.reason}` },
            { status: 500 },
          ),
        ),
      );
    const completedRefs = collectCompletedWithdrawalRefs(events);
    for (const ev of events) {
      const pending = toPendingWithdrawalRecord(ev, completedRefs);
      if (pending !== null) {
        return pending;
      }
    }

    return null;
  });

const recordDurableWithdrawalDeclaration = (input: {
  readonly consumerEmail: string;
  readonly consumerName: string;
  readonly planTier: string;
  readonly referenceId: string;
  readonly requestedAtIso: string;
  readonly store: OperationalStore["Service"];
  readonly subscriptionId: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<void, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const metadataJson = yield* Schema.encodeEffect(WithdrawalDeclarationJsonSchema)({
      consumerEmail: input.consumerEmail,
      consumerName: input.consumerName,
      planTier: input.planTier,
      referenceId: input.referenceId,
      requestedAtIso: input.requestedAtIso,
      subscriptionId: input.subscriptionId,
    }).pipe(Effect.orElseSucceed(() => "{}"));

    yield* input.store
      .recordAuditEvent({
        action: "billing.contract_withdrawal_requested",
        actorId: input.userId,
        actorKind: "human",
        actorLabel: input.userId,
        category: "workspace",
        createdAtIso: input.requestedAtIso,
        id: `aud_${randomTokenHex(10)}`,
        ipAddress: "workspace-session",
        metadataJson,
        targetId: input.workspaceId,
        workspaceId: input.workspaceId,
      })
      .pipe(
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to record withdrawal declaration: ${err.reason}` },
            { status: 500 },
          ),
        ),
      );
  });

const makeFallbackFreeBilling = (workspaceId: string): WorkspaceBillingSnapshot => ({
  billingEnabled: true,
  byoXAppConfigured: false,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  tier: "free",
  workspaceId,
});

const resolveWithdrawalTarget = (input: {
  readonly nowMs: number;
  readonly nowIso: string;
  readonly pending: PendingWithdrawalRecord | null;
  readonly preBilling: WorkspaceBillingSnapshot | null;
  readonly workspaceId: string;
}): Effect.Effect<
  {
    readonly billing: WorkspaceBillingSnapshot;
    readonly currentPlanTier: string;
    readonly declarationAtIso: string;
    readonly declarationTimeMs: number;
    readonly existingSubscriptionId: string;
    readonly hasExistingPending: boolean;
    readonly referenceId: string;
  },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const active = resolvePaidSubscriptionForWithdrawal(input.preBilling);
    if (active !== null) {
      const referenceId = `wdr_${(yield* sha256Hex(`withdraw:${input.workspaceId}:${active.existingSubscriptionId}`)).slice(0, 16)}`;
      const matchingPending =
        input.pending?.subscriptionId === active.existingSubscriptionId ? input.pending : null;

      return {
        billing: active.billing,
        currentPlanTier: active.currentPlanTier,
        declarationAtIso: matchingPending?.requestedAtIso ?? input.nowIso,
        declarationTimeMs: matchingPending?.requestedAtMs ?? input.nowMs,
        existingSubscriptionId: active.existingSubscriptionId,
        hasExistingPending: matchingPending !== null,
        referenceId,
      };
    }

    if (input.pending === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "No active paid subscription exists for this workspace" },
          { status: 400 },
        ),
      );
    }

    return {
      billing: input.preBilling ?? makeFallbackFreeBilling(input.workspaceId),
      currentPlanTier: input.pending.planTier,
      declarationAtIso: input.pending.requestedAtIso,
      declarationTimeMs: input.pending.requestedAtMs,
      existingSubscriptionId: input.pending.subscriptionId,
      hasExistingPending: true,
      referenceId: input.pending.referenceId,
    };
  });

const verifyEligibleWithdrawalSubscription = (input: {
  readonly declarationTimeMs: number;
  readonly existingSubscriptionId: string;
  readonly publicHttp: PublicHttp["Service"];
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials>;
}) =>
  Effect.gen(function* () {
    const existingSub = yield* GetSubscription({
      subscription_exposed_id: input.existingSubscriptionId,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to verify Stripe subscription for withdrawal: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    if (existingSub === null || existingSub.status === "incomplete_expired") {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "This subscription has already ended" },
          { status: 409 },
        ),
      );
    }

    const subscribedAtMs = existingSub.created * 1000;
    const deadlineMs = computeFrenchWithdrawalDeadlineMs(subscribedAtMs);
    if (input.declarationTimeMs > deadlineMs) {
      const startedDate = parisDateFormatter.format(subscribedAtMs);

      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error: `The 14-day statutory withdrawal window has expired for this subscription (started on ${startedDate}). Use Cancel plan to stop future renewals, or email legal@peal.social if you believe this is an error.`,
          },
          { status: 422 },
        ),
      );
    }

    return {
      alreadyCanceledInStripe: existingSub.status === "canceled",
      customerId: extractStripeObjectId(existingSub.customer),
      subscribedAt: existingSub.created,
    };
  });

const syncDowngradedBillingDomain = (input: {
  readonly auth: AuthService["Service"];
  readonly maybePeal: Option.Option<typeof PealApi.Client.Service>;
  readonly stripeCustomerId: string | null;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybePeal)) {
      return;
    }

    const systemHeaders = yield* input.auth.internalSystemHeaders("billing-withdrawal");
    const effectiveCustomerId = nonEmptyOrNull(input.stripeCustomerId);
    const currentEntitlements = yield* input.maybePeal.value.WorkspaceEntitlements.get(
      WorkspaceId.make(input.workspaceId),
      { headers: systemHeaders },
    ).pipe(Effect.orElseSucceed(() => null));

    yield* input.maybePeal.value
      .ChangePlanTier(
        new ChangePlanTier({
          cancelAtPeriodEnd: false,
          hasPaymentMethod: currentEntitlements?.hasPaymentMethod ?? effectiveCustomerId !== null,
          stripeCustomerId:
            effectiveCustomerId !== null ? StripeId.make(effectiveCustomerId) : null,
          stripeSubscriptionId: null,
          tier: "free",
          workspaceId: WorkspaceId.make(input.workspaceId),
        }),
        { headers: systemHeaders },
      )
      .pipe(
        Effect.catchTag("BillingNotActive", () => Effect.void),
        Effect.catch((err) =>
          Effect.logWarning("Domain billing downgrade after withdrawal failed").pipe(
            Effect.annotateLogs({ error: String(err), workspaceId: input.workspaceId }),
          ),
        ),
      );
  });

const sendWithdrawalAcknowledgmentEmail = (input: {
  readonly config: ServerConfigValues;
  readonly consumerEmail: string;
  readonly consumerName: string;
  readonly currentPlanTier: string;
  readonly maybeMailer: Option.Option<Mailer["Service"]>;
  readonly referenceId: string;
  readonly refundedCents: number;
  readonly store: OperationalStore["Service"];
  readonly subscriptionId: string;
  readonly userId: string;
  readonly withdrawnAtIso: string;
  readonly workspaceId: string;
}): Effect.Effect<boolean> => {
  const recordEmailFailure = (error: string) =>
    recordOwnerAudit({
      action: "billing.contract_withdrawal_email_failed",
      category: "workspace",
      metadata: {
        consumerEmail: input.consumerEmail,
        consumerName: input.consumerName,
        error,
        referenceId: input.referenceId,
        refundedCents: String(input.refundedCents),
        withdrawnAtIso: input.withdrawnAtIso,
      },
      store: input.store,
      targetId: input.workspaceId,
      userId: input.userId,
      workspaceId: input.workspaceId,
    }).pipe(Effect.as(false));

  if (Option.isNone(input.maybeMailer)) {
    return recordEmailFailure("Mailer service unavailable");
  }

  const appOrigin = input.config.appUrl.replace(/\/+$/u, "");
  const mailer = input.maybeMailer.value;

  return mailer
    .send({
      email: {
        consumerEmail: input.consumerEmail,
        consumerName: input.consumerName,
        kind: "contractWithdrawalAcknowledged",
        planTier: input.currentPlanTier,
        referenceId: input.referenceId,
        refundedUsd: formatUsdCentsForEmail(input.refundedCents),
        settingsUrl: `${appOrigin}/${encodeURIComponent(input.workspaceId)}/settings/billing`,
        withdrawnAtIso: input.withdrawnAtIso,
        workspaceName: input.workspaceId,
      },
      idempotencyKey: `withdraw-ack:${input.workspaceId}:${input.subscriptionId}`,
      to: input.consumerEmail,
    })
    .pipe(
      Effect.retry({
        schedule: Schedule.exponential(Duration.millis(100), 2),
        times: 2,
      }),
      Effect.as(true),
      Effect.catch((err) =>
        Effect.logWarning("Failed to deliver withdrawal acknowledgment email").pipe(
          Effect.annotateLogs({
            error: err.reason,
            referenceId: input.referenceId,
            workspaceId: input.workspaceId,
          }),
          Effect.andThen(recordEmailFailure(err.reason)),
        ),
      ),
    );
};

const recoverExistingRefundTotals = (input: {
  readonly publicHttp: PublicHttp["Service"];
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials>;
  readonly target: RefundTarget;
}): Effect.Effect<{ readonly amount: number; readonly ids: readonly string[] }> =>
  GetRefunds({
    ...(input.target.kind === "payment_intent"
      ? { payment_intent: input.target.ref }
      : { charge: input.target.ref }),
    limit: 100,
  }).pipe(
    Effect.provide(input.stripeCredsLayer),
    Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
    Effect.map((res) => {
      const succeeded = res.data.filter((r) => r.status !== "failed" && r.status !== "canceled");
      if (succeeded.length === 0) {
        return { amount: input.target.amountPaid, ids: [] as readonly string[] };
      }

      return {
        amount: succeeded.reduce((sum, r) => sum + r.amount, 0),
        ids: succeeded.map((r) => r.id),
      };
    }),
    Effect.orElseSucceed(() => ({ amount: input.target.amountPaid, ids: [] as readonly string[] })),
  );

const refundSubscriptionPaidInvoices = (input: {
  readonly publicHttp: PublicHttp["Service"];
  readonly referenceId: string;
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials>;
  readonly subscriptionId: string;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly refundedCents: number; readonly refundIds: readonly string[] },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const invoices = yield* GetInvoices({
      limit: 100,
      status: "paid",
      subscription: input.subscriptionId,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to list Stripe invoices for withdrawal refund: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    let refundedCents = 0;
    const refundIds: string[] = [];

    for (const invoice of invoices.data) {
      if (invoice.amount_paid <= 0) {
        continue;
      }

      const invoicePayments = yield* GetInvoicePayments({
        invoice: invoice.id,
        limit: 100,
        status: "paid",
      }).pipe(
        Effect.provide(input.stripeCredsLayer),
        Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
        Effect.map((res) => res.data),
        Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed([] as InvoicePayment[])),
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to inspect Stripe invoice payments for refund: ${String(err)}` },
            { status: 502 },
          ),
        ),
      );

      const payments =
        invoicePayments.length > 0 ? invoicePayments : (invoice.payments?.data ?? []);
      const targets = extractRefundTargets(payments, invoice.amount_paid);

      for (const target of targets) {
        const refund = yield* CreateRefund({
          ...(target.kind === "payment_intent"
            ? { payment_intent: target.ref }
            : { charge: target.ref }),
          idempotencyKey: `withdraw:${input.workspaceId}:${input.subscriptionId}:${target.ref}`,
          metadata: {
            reason: "eu_14_day_withdrawal",
            referenceId: input.referenceId,
            workspaceId: input.workspaceId,
          },
          reason: "requested_by_customer",
        }).pipe(
          Effect.provide(input.stripeCredsLayer),
          Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
          Effect.catchIf(isStripeAlreadyRefundedError, () => Effect.succeed(null)),
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Stripe withdrawal refund failed: ${String(err)}` },
              { status: 502 },
            ),
          ),
        );

        if (refund !== null) {
          refundedCents += refund.amount;
          refundIds.push(refund.id);
        } else {
          const recovered = yield* recoverExistingRefundTotals({
            publicHttp: input.publicHttp,
            stripeCredsLayer: input.stripeCredsLayer,
            target,
          });
          refundedCents += recovered.amount;
          refundIds.push(...recovered.ids);
        }
      }
    }

    return { refundedCents, refundIds };
  });

const isTerminalSubscriptionStatus = (status: string | undefined): boolean =>
  status === "canceled" || status === "incomplete_expired";

const nonEmptyOrNull = (value: string | null | undefined): string | null =>
  value !== undefined && value !== null && value.length > 0 ? value : null;

const resolveStripePriceId = (
  config: ServerConfigValues,
  tier: PaidPlanTier,
): Option.Option<string> => {
  if (tier === "pro") {
    return config.stripePricePro;
  }

  if (tier === "agency") {
    return config.stripePriceAgency;
  }

  return config.stripePriceScale;
};

const resolvePlanSwitchPortalConfiguration = (
  config: ServerConfigValues,
  tier: PaidPlanTier,
): Option.Option<string> => {
  if (tier === "pro") {
    return Option.orElse(
      config.stripePortalSwitchPro,
      () => config.stripeBillingPortalConfiguration,
    );
  }

  if (tier === "agency") {
    return Option.orElse(
      config.stripePortalSwitchAgency,
      () => config.stripeBillingPortalConfiguration,
    );
  }

  return Option.orElse(
    config.stripePortalSwitchScale,
    () => config.stripeBillingPortalConfiguration,
  );
};

const loadWorkspaceBillingOr500 = (store: OperationalStore["Service"], workspaceId: string) =>
  store
    .getWorkspaceBilling(workspaceId)
    .pipe(
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to read workspace billing state: ${err.reason}` },
          { status: 500 },
        ),
      ),
    );

const tryStartPlanSwitchPortalSession = (input: {
  readonly cancelUrl: string;
  readonly config: ServerConfigValues;
  readonly existingCustomerId: string;
  readonly existingSubscriptionId: string;
  readonly grantedTier: PlanTier | undefined;
  readonly ownerUserId: string;
  readonly publicHttp: PublicHttp["Service"];
  readonly quantity: number;
  readonly store: OperationalStore["Service"];
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials>;
  readonly successUrl: string;
  readonly targetPriceId: string;
  readonly tier: PaidPlanTier;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly sessionId: string; readonly url: string } | null,
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const existingSub = yield* GetSubscription({
      subscription_exposed_id: input.existingSubscriptionId,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to verify existing Stripe subscription: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    if (existingSub === null || isTerminalSubscriptionStatus(existingSub.status)) {
      return null;
    }

    if (existingSub.status === "incomplete") {
      yield* DeleteSubscription({
        subscription_exposed_id: input.existingSubscriptionId,
      }).pipe(
        Effect.provide(input.stripeCredsLayer),
        Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
        Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to cancel incomplete Stripe subscription: ${String(err)}` },
            { status: 502 },
          ),
        ),
      );

      return null;
    }

    const firstItem = existingSub.items?.data?.[0];
    const isOtherPlan = firstItem !== undefined && firstItem.price?.id !== input.targetPriceId;
    const currentTier = tierFromPriceId(firstItem?.price?.id, input.config);
    const isOnGrantedPlan =
      currentTier === null || paidTierRank(currentTier) <= paidTierRank(input.grantedTier);
    // Stripe credits the rest of the old plan at its full price, even when nobody paid for it. The
    // owner pays the open invoice on the portal homepage before switching again. A voided invoice
    // leaves nothing to pay, so it only blocks the switch away from a plan Peal never granted.
    const isPlanChange =
      isOtherPlan &&
      existingSub.status !== "past_due" &&
      existingSub.status !== "unpaid" &&
      (yield* readStripeInvoiceStanding(input.existingSubscriptionId).pipe(
        Effect.map(
          (standing) => standing === "paidUp" || (standing === "nothingOwed" && isOnGrantedPlan),
        ),
        Effect.provide(input.stripeCredsLayer),
        Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to verify existing Stripe invoices: ${String(err)}` },
            { status: 502 },
          ),
        ),
      ));
    const flowData: CreateBillingPortalSessionRequestFlowData | undefined = isPlanChange
      ? {
          after_completion: {
            redirect: { return_url: input.successUrl },
            type: "redirect",
          },
          subscription_update_confirm: {
            items: [{ id: firstItem.id, price: input.targetPriceId, quantity: input.quantity }],
            subscription: input.existingSubscriptionId,
          },
          type: "subscription_update_confirm",
        }
      : undefined;
    const portalConfiguration = isPlanChange
      ? resolvePlanSwitchPortalConfiguration(input.config, input.tier)
      : input.config.stripeBillingPortalConfiguration;
    const auditFlow = isPlanChange ? "subscription_update_confirm" : "portal_homepage";

    const portalSession = yield* CreateBillingPortalSession({
      ...(Option.isSome(portalConfiguration) ? { configuration: portalConfiguration.value } : {}),
      customer: input.existingCustomerId,
      ...(flowData !== undefined ? { flow_data: flowData } : {}),
      return_url: input.cancelUrl,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Stripe Billing Portal plan switch failed: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    yield* recordOwnerAudit({
      action: "billing.plan_switch_started",
      category: "workspace",
      metadata: {
        flow: auditFlow,
        sessionId: portalSession.id,
        subscriptionId: input.existingSubscriptionId,
        tier: input.tier,
      },
      store: input.store,
      targetId: input.workspaceId,
      userId: input.ownerUserId,
      workspaceId: input.workspaceId,
    });

    return {
      sessionId: portalSession.id,
      url: portalSession.url,
    };
  });

/**
 * Stripe Checkout & Customer Billing Portal endpoints for Peal Cloud self-serve upgrades and card management.
 * Redirect URLs are strictly origin-locked to `PEAL_APP_URL` to prevent open redirects.
 */
export const BillingRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const auth = yield* AuthService;
    const publicHttp = yield* PublicHttp;
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePeal = yield* Effect.serviceOption(PealApi.Client);

    const stripeCredsLayer = Option.isSome(config.stripeApiKey)
      ? StripeCredentials.credentials({
          apiKey: config.stripeApiKey.value,
        })
      : null;

    const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PublicHttp, publicHttp),
      );

    yield* router.add("POST", "/api/billing/:workspaceId/checkout", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const { owner, stripeCredsLayer: activeStripeCreds } = yield* requireStripeBillingOwner({
          config,
          headers: request.headers,
          stripeCredsLayer,
          workspaceId,
        });

        const body = yield* readBoundedJsonBody(request, CheckoutRequestSchema);
        const priceIdOpt = resolveStripePriceId(config, body.tier);

        if (Option.isNone(priceIdOpt)) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Stripe price ID for "${body.tier}" tier is not configured` },
            { status: 503 },
          );
        }

        const successUrl = resolveSafeAppRedirectUrl(
          body.successUrl,
          `/${encodeURIComponent(workspaceId)}/settings/billing?checkout=success`,
          config.appUrl,
        );
        const cancelUrl = resolveSafeAppRedirectUrl(
          body.cancelUrl,
          `/${encodeURIComponent(workspaceId)}/settings/billing?checkout=cancelled`,
          config.appUrl,
        );

        if (successUrl === null || cancelUrl === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Checkout redirect URLs must match the Peal application origin" },
            { status: 400 },
          );
        }

        const billing = yield* loadWorkspaceBillingOr500(store, workspaceId);
        const existingCustomerId = nonEmptyOrNull(billing?.stripeCustomerId);
        const existingSubscriptionId = nonEmptyOrNull(billing?.stripeSubscriptionId);
        const connectedAccounts = yield* store
          .countWorkspaceTokens(workspaceId, "social")
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe(
                { error: `Failed to count connected accounts: ${err.reason}` },
                { status: 500 },
              ),
            ),
          );
        const quantity = planSubscriptionQuantity(body.tier, connectedAccounts);

        // When a workspace already has a non-terminal Stripe subscription, NEVER create a second
        // Checkout subscription (which would double-bill). Open a Stripe-hosted Billing Portal
        // confirmation flow (`subscription_update_confirm`) for plan changes, or the general
        // portal homepage when already on the target price or when an invoice is still unpaid.
        if (existingCustomerId !== null && existingSubscriptionId !== null) {
          const planSwitch = yield* tryStartPlanSwitchPortalSession({
            cancelUrl,
            config,
            existingCustomerId,
            existingSubscriptionId,
            grantedTier: billing?.tier,
            ownerUserId: owner.userId,
            publicHttp,
            quantity,
            store,
            stripeCredsLayer: activeStripeCreds,
            successUrl,
            targetPriceId: priceIdOpt.value,
            tier: body.tier,
            workspaceId,
          });

          if (planSwitch !== null) {
            return HttpServerResponse.jsonUnsafe(planSwitch);
          }
        }

        const session = yield* CreateCheckoutSession({
          cancel_url: cancelUrl,
          client_reference_id: workspaceId,
          ...(existingCustomerId !== null ? { customer: existingCustomerId } : {}),
          line_items: [{ price: priceIdOpt.value, quantity }],
          // Stripe is the merchant of record: it charges, files and pays sales tax and VAT in 80+
          // countries. It sets the currency, tax and address options, and refuses them from us.
          managed_payments: { enabled: true },
          metadata: {
            planTier: body.tier,
            workspaceId,
          },
          mode: "subscription",
          subscription_data: {
            metadata: {
              planTier: body.tier,
              workspaceId,
            },
          },
          success_url: successUrl,
        }).pipe(
          Effect.provide(activeStripeCreds),
          Effect.provideService(HttpClient.HttpClient, publicHttp.client),
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Stripe Checkout session creation failed: ${String(err)}` },
              { status: 502 },
            ),
          ),
        );

        yield* recordOwnerAudit({
          action: "billing.checkout_started",
          category: "workspace",
          metadata: { sessionId: session.id, tier: body.tier },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({
          sessionId: session.id,
          url: session.url,
        });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // Saves which accounts stay active if the plan shrinks. `AccountLimitsWorker` applies it.
    yield* router.add("POST", "/api/billing/:workspaceId/keep-accounts", (request) =>
      Effect.gen(function* () {
        const { workspaceId = "" } = yield* HttpRouter.params;
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, KeepAccountsRequestSchema);

        yield* store
          .setKeptAccounts(workspaceId, body.accountIds)
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe(
                { error: `Failed to save the accounts to keep: ${err.reason}` },
                { status: 500 },
              ),
            ),
          );
        yield* recordOwnerAudit({
          action: "billing.kept_accounts_chosen",
          category: "workspace",
          metadata: { count: String(body.accountIds.length) },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({ ok: true });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    yield* router.add("POST", "/api/billing/:workspaceId/portal", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const { owner, stripeCredsLayer: activeStripeCreds } = yield* requireStripeBillingOwner({
          config,
          headers: request.headers,
          stripeCredsLayer,
          workspaceId,
        });

        const body = yield* readBoundedJsonBody(request, PortalRequestSchema).pipe(
          Effect.orElseSucceed(() => ({ returnUrl: undefined })),
        );

        const returnUrl = resolveSafeAppRedirectUrl(
          body.returnUrl,
          `/${encodeURIComponent(workspaceId)}/settings/billing`,
          config.appUrl,
        );

        if (returnUrl === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Portal returnUrl must match the Peal application origin" },
            { status: 400 },
          );
        }

        const billing = yield* loadWorkspaceBillingOr500(store, workspaceId);

        if (billing === null || billing.stripeCustomerId === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "No active Stripe customer exists for this workspace yet" },
            { status: 400 },
          );
        }

        const portalSession = yield* CreateBillingPortalSession({
          ...(Option.isSome(config.stripeBillingPortalConfiguration)
            ? { configuration: config.stripeBillingPortalConfiguration.value }
            : {}),
          customer: billing.stripeCustomerId,
          return_url: returnUrl,
        }).pipe(
          Effect.provide(activeStripeCreds),
          Effect.provideService(HttpClient.HttpClient, publicHttp.client),
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Stripe Billing Portal creation failed: ${String(err)}` },
              { status: 502 },
            ),
          ),
        );

        yield* recordOwnerAudit({
          action: "billing.portal_opened",
          category: "workspace",
          metadata: { customerId: billing.stripeCustomerId },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({
          url: portalSession.url,
        });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    yield* router.add("POST", "/api/billing/:workspaceId/withdraw", (request) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const workspaceId = params["workspaceId"] ?? "";
          const { owner, stripeCredsLayer: activeStripeCreds } = yield* requireStripeBillingOwner({
            config,
            headers: request.headers,
            stripeCredsLayer,
            workspaceId,
          });
          const { consumerEmail, consumerName } = yield* parseWithdrawalInput(request);
          const nowMs = yield* Clock.currentTimeMillis;
          const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

          const preBilling = yield* loadWorkspaceBillingOr500(store, workspaceId);

          // The right of withdrawal belongs to consumers (Code de la consommation, article liminaire
          // and L. 221-18). L. 221-3 extends it to small businesses only for contracts signed in person.
          if (preBilling?.boughtAsBusiness === true) {
            return yield* Effect.fail(
              HttpServerResponse.jsonUnsafe(
                {
                  error:
                    "This plan was bought with a business tax ID, so the consumer right of withdrawal doesn't apply. If you bought it as a consumer, email legal@peal.social.",
                },
                { status: 422 },
              ),
            );
          }

          const pending = yield* findPendingWithdrawalRequest(store, workspaceId);
          const target = yield* resolveWithdrawalTarget({
            nowIso,
            nowMs,
            pending,
            preBilling,
            workspaceId,
          });

          // Persist the timely withdrawal declaration durably BEFORE any Stripe call (fails with
          // 500 on store error) so proof of dispatch survives Stripe outages and late retries.
          if (!target.hasExistingPending) {
            yield* recordDurableWithdrawalDeclaration({
              consumerEmail,
              consumerName,
              planTier: target.currentPlanTier,
              referenceId: target.referenceId,
              requestedAtIso: target.declarationAtIso,
              store,
              subscriptionId: target.existingSubscriptionId,
              userId: owner.userId,
              workspaceId,
            });
          }

          const { alreadyCanceledInStripe, customerId, subscribedAt } =
            yield* verifyEligibleWithdrawalSubscription({
              declarationTimeMs: target.declarationTimeMs,
              existingSubscriptionId: target.existingSubscriptionId,
              publicHttp,
              stripeCredsLayer: activeStripeCreds,
            });

          const { refundedCents, refundIds } = yield* refundSubscriptionPaidInvoices({
            publicHttp,
            referenceId: target.referenceId,
            stripeCredsLayer: activeStripeCreds,
            subscriptionId: target.existingSubscriptionId,
            workspaceId,
          });

          // A withdrawal is free, so nothing may be left for the settlement that follows the end of
          // the subscription.
          if (customerId !== null) {
            yield* dropStripeBalance({
              customerId,
              subscribedAt,
              subscriptionId: target.existingSubscriptionId,
            }).pipe(
              Effect.provide(activeStripeCreds),
              Effect.provideService(HttpClient.HttpClient, publicHttp.client),
              Effect.mapError((err) =>
                HttpServerResponse.jsonUnsafe(
                  { error: `Failed to cancel unpaid Stripe charges: ${String(err)}` },
                  { status: 502 },
                ),
              ),
            );
          }

          if (!alreadyCanceledInStripe) {
            yield* DeleteSubscription({
              subscription_exposed_id: target.existingSubscriptionId,
            }).pipe(
              Effect.provide(activeStripeCreds),
              Effect.provideService(HttpClient.HttpClient, publicHttp.client),
              Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
              Effect.mapError((err) =>
                HttpServerResponse.jsonUnsafe(
                  { error: `Failed to terminate Stripe subscription after refund: ${String(err)}` },
                  { status: 502 },
                ),
              ),
            );
          }

          // Never inserts, so a workspace erased while Stripe answered stays erased.
          yield* store
            .updateWorkspaceBilling({
              ...target.billing,
              boughtAsBusiness: false,
              stripeSubscriptionId: null,
              tier: "free",
            })
            .pipe(
              Effect.mapError((err) =>
                HttpServerResponse.jsonUnsafe(
                  { error: `Failed to persist downgraded workspace billing state: ${err.reason}` },
                  { status: 500 },
                ),
              ),
            );

          yield* syncDowngradedBillingDomain({
            auth,
            maybePeal,
            stripeCustomerId: target.billing.stripeCustomerId,
            workspaceId,
          });

          const emailDelivered = yield* sendWithdrawalAcknowledgmentEmail({
            config,
            consumerEmail,
            consumerName,
            currentPlanTier: target.currentPlanTier,
            maybeMailer,
            referenceId: target.referenceId,
            refundedCents,
            store,
            subscriptionId: target.existingSubscriptionId,
            userId: owner.userId,
            withdrawnAtIso: target.declarationAtIso,
            workspaceId,
          });

          yield* recordOwnerAudit({
            action: "billing.contract_withdrawn",
            category: "workspace",
            metadata: {
              consumerEmail,
              consumerName,
              emailDelivered: String(emailDelivered),
              referenceId: target.referenceId,
              refundedCents: String(refundedCents),
              refundIds: refundIds.join(","),
              subscriptionId: target.existingSubscriptionId,
              withdrawnAtIso: target.declarationAtIso,
            },
            store,
            targetId: workspaceId,
            userId: owner.userId,
            workspaceId,
          });

          return HttpServerResponse.jsonUnsafe({
            acknowledgedEmail: consumerEmail,
            emailDelivered,
            planTier: "free",
            referenceId: target.referenceId,
            refundedCents,
            refundIds,
            subscriptionId: target.existingSubscriptionId,
            withdrawnAtIso: target.declarationAtIso,
          });
        }).pipe(
          Effect.catch((res) => Effect.succeed(res)),
          withServices,
        ),
      ),
    );
  }),
);
