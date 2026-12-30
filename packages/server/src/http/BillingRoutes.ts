import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import type { CreateBillingPortalSessionRequestFlowData } from "@distilled.cloud/stripe/stripe";
import {
  CreateBillingPortalSession,
  CreateCheckoutSession,
  DeleteSubscription,
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import { ChangePlanTier, PealApi, StripeId } from "@peal/domain";
import { SingleEmailAddress } from "@peal/shared/EmailAddress";
import { WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { planSubscriptionQuantity } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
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
import { SqlClient } from "effect/sql/SqlClient";
import { AdvisoryLockError } from "../auth/AdvisoryLock.ts";
import { AuthService } from "../auth/AuthService.ts";
import { CHECKOUT_STARTED_ACTION, closeLatestCheckout } from "../billing/StripeCheckout.ts";
import { formatRefundAmountsForEmail, undoStripeSubscription } from "../billing/StripeRefund.ts";
import {
  idOf,
  isStripeAlreadyGoneError,
  isTerminalSubscriptionStatus,
  readStripeInvoiceStanding,
} from "../billing/StripeSettlement.ts";
import {
  paidTierRank,
  tierFromPriceId,
  withWorkspaceStripeLock,
} from "../billing/StripeWebhook.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { WorkspaceBillingSnapshot } from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { workspaceDisplayName } from "../mail/WorkspaceDisplayName.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { scheduleWithdrawalEmailRetry } from "../workers/WithdrawalEmailWorker.ts";
import { makeAnswerOnce } from "./AnswerOnce.ts";
import {
  orUnavailableResponse,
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
  termsAcceptedVersion: Schema.optional(Schema.NonEmptyString.check(Schema.isMaxLength(64))),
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

const BILLING_UNAVAILABLE = "Peal couldn't reach its billing records. Try again in a moment.";
const WITHDRAWAL_CALENDAR_DAYS = 14;
const WITHDRAWAL_REQUESTED_ACTION = "billing.contract_withdrawal_requested";
const WITHDRAWN_ACTION = "billing.contract_withdrawn";
const isAdvisoryLockError = Schema.is(AdvisoryLockError);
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
  const metonicYear = year % 19;
  const century = Math.floor(year / 100);
  const yearOfCentury = year % 100;
  const centuryLeapDays = Math.floor(century / 4);
  const centuryRemainder = century % 4;
  const lunarCorrection = Math.floor((century + 8) / 25);
  const lunarShift = Math.floor((century - lunarCorrection + 1) / 3);
  const daysToFullMoon = (19 * metonicYear + century - centuryLeapDays - lunarShift + 15) % 30;
  const leapYearsOfCentury = Math.floor(yearOfCentury / 4);
  const yearsSinceLeapYear = yearOfCentury % 4;
  const daysToSunday =
    (32 + 2 * centuryRemainder + 2 * leapYearsOfCentury - daysToFullMoon - yearsSinceLeapYear) % 7;
  const lateFullMoonCorrection = Math.floor(
    (metonicYear + 11 * daysToFullMoon + 22 * daysToSunday) / 451,
  );
  const month = Math.floor((daysToFullMoon + daysToSunday - 7 * lateFullMoonCorrection + 114) / 31);
  const day = ((daysToFullMoon + daysToSunday - 7 * lateFullMoonCorrection + 114) % 31) + 1;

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
    Number(parts.find((part) => part.type === type)?.value ?? "0");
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
    if (ev.action !== WITHDRAWN_ACTION) {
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
  if (ev.action !== WITHDRAWAL_REQUESTED_ACTION) {
    return null;
  }
  const meta = decodeWithdrawalAuditMeta(ev.metadataJson);
  const referenceId = meta?.referenceId ?? "";
  const subscriptionId = meta?.subscriptionId ?? "";
  if (referenceId.length === 0 || subscriptionId.length === 0 || completedRefs.has(referenceId)) {
    return null;
  }
  const requestedAtIso = meta?.requestedAtIso ?? ev.createdAtIso;
  const maybeRequestedAt = Option.orElse(DateTime.make(requestedAtIso), () =>
    DateTime.make(ev.createdAtIso),
  );

  return {
    planTier: meta?.planTier ?? "pro",
    referenceId,
    requestedAtIso,
    requestedAtMs: Option.isSome(maybeRequestedAt)
      ? DateTime.toEpochMillis(maybeRequestedAt.value)
      : 0,
    subscriptionId,
  };
};

const findPendingWithdrawalRequest = (
  store: OperationalStore["Service"],
  workspaceId: string,
): Effect.Effect<PendingWithdrawalRecord | null, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const events = yield* store
      .listAuditEventsByAction(workspaceId, [WITHDRAWAL_REQUESTED_ACTION, WITHDRAWN_ACTION])
      .pipe(
        Effect.mapError((error) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to inspect pending withdrawal records: ${error.reason}` },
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
        action: WITHDRAWAL_REQUESTED_ACTION,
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
        Effect.mapError((error) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to record withdrawal declaration: ${error.reason}` },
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
      Effect.mapError((error) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to verify Stripe subscription for withdrawal: ${String(error)}` },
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
      customerId: idOf(existingSub.customer),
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
        Effect.catch((error) =>
          Effect.logWarning("Domain billing downgrade after withdrawal failed").pipe(
            Effect.annotateLogs({ error: String(error), workspaceId: input.workspaceId }),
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
  readonly refundedAmountFormatted: string;
  readonly refundedCents: number;
  readonly store: OperationalStore["Service"];
  readonly subscriptionId: string;
  readonly userId: string;
  readonly withdrawnAtIso: string;
  readonly workspaceId: string;
  readonly workspaceName: string;
}): Effect.Effect<boolean> => {
  const appOrigin = input.config.appUrl.replace(/\/+$/u, "");
  const idempotencyKey = `withdraw-ack:${input.workspaceId}:${input.subscriptionId}`;
  const settingsUrl = `${appOrigin}/${encodeURIComponent(input.workspaceId)}/settings/billing`;

  const enqueueRetryAndRecordFailure = (error: string): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      const retryScheduled = yield* scheduleWithdrawalEmailRetry(input.store, {
        consumerEmail: input.consumerEmail,
        consumerName: input.consumerName,
        idempotencyKey,
        planTier: input.currentPlanTier,
        referenceId: input.referenceId,
        refundedAmount: input.refundedAmountFormatted,
        settingsUrl,
        subscriptionId: input.subscriptionId,
        userId: input.userId,
        withdrawnAtIso: input.withdrawnAtIso,
        workspaceId: input.workspaceId,
        workspaceName: input.workspaceName,
      }).pipe(
        Effect.as(true),
        Effect.catch((scheduleErr) =>
          Effect.logWarning(
            "Failed to enqueue durable retry for withdrawal acknowledgment email",
          ).pipe(
            Effect.annotateLogs({
              error: scheduleErr.reason,
              referenceId: input.referenceId,
              workspaceId: input.workspaceId,
            }),
            Effect.as(false),
          ),
        ),
      );

      yield* recordOwnerAudit({
        action: "billing.contract_withdrawal_email_failed",
        category: "workspace",
        metadata: {
          consumerEmail: input.consumerEmail,
          consumerName: input.consumerName,
          error,
          referenceId: input.referenceId,
          refundedAmount: input.refundedAmountFormatted,
          refundedCents: String(input.refundedCents),
          retryScheduled: String(retryScheduled),
          subscriptionId: input.subscriptionId,
          withdrawnAtIso: input.withdrawnAtIso,
        },
        store: input.store,
        targetId: input.workspaceId,
        userId: input.userId,
        workspaceId: input.workspaceId,
      });

      return false;
    });

  if (Option.isNone(input.maybeMailer)) {
    return enqueueRetryAndRecordFailure("Mailer service unavailable");
  }

  const mailer = input.maybeMailer.value;

  return mailer
    .send({
      email: {
        consumerEmail: input.consumerEmail,
        consumerName: input.consumerName,
        kind: "contractWithdrawalAcknowledged",
        planTier: input.currentPlanTier,
        referenceId: input.referenceId,
        refundedAmount: input.refundedAmountFormatted,
        settingsUrl,
        subscriptionId: input.subscriptionId,
        withdrawnAtIso: input.withdrawnAtIso,
        workspaceName: input.workspaceName,
      },
      idempotencyKey,
      to: input.consumerEmail,
    })
    .pipe(
      Effect.retry({
        schedule: Schedule.exponential(Duration.millis(100), 2),
        times: 2,
      }),
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning("Failed to deliver withdrawal acknowledgment email").pipe(
          Effect.annotateLogs({
            error: error.reason,
            referenceId: input.referenceId,
            workspaceId: input.workspaceId,
          }),
          Effect.andThen(enqueueRetryAndRecordFailure(error.reason)),
        ),
      ),
    );
};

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
      Effect.mapError((error) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to read workspace billing state: ${error.reason}` },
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
  readonly termsAcceptedAtIso?: string;
  readonly termsAcceptedVersion?: string;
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
      Effect.mapError((error) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to verify existing Stripe subscription: ${String(error)}` },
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
        Effect.mapError((error) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to cancel incomplete Stripe subscription: ${String(error)}` },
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
        Effect.mapError((error) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to verify existing Stripe invoices: ${String(error)}` },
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
      Effect.mapError((error) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Stripe Billing Portal plan switch failed: ${String(error)}` },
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
        ...(input.termsAcceptedVersion !== undefined && input.termsAcceptedAtIso !== undefined
          ? {
              termsAcceptedAtIso: input.termsAcceptedAtIso,
              termsAcceptedVersion: input.termsAcceptedVersion,
            }
          : {}),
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
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const database = Option.match(maybeSql, {
      onNone: () => Context.empty(),
      onSome: (sql) => Context.make(SqlClient, sql),
    });
    const answerOnce = yield* makeAnswerOnce;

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

    /** Two billing changes to a workspace never overlap, or it could pay twice or lose a refund. */
    const oneAtATime = <A, R>(
      workspaceId: string,
      change: Effect.Effect<A, HttpServerResponse.HttpServerResponse, R>,
    ): Effect.Effect<A, HttpServerResponse.HttpServerResponse, R> =>
      withWorkspaceStripeLock(workspaceId, change).pipe(
        Effect.catchIf(isAdvisoryLockError, (error) =>
          Effect.fail(error).pipe(orUnavailableResponse(BILLING_UNAVAILABLE)),
        ),
        Effect.provideContext(database),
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

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const rawTermsVersion = body.termsAcceptedVersion?.trim();
            const termsAcceptedVersion =
              rawTermsVersion !== undefined && rawTermsVersion.length > 0
                ? rawTermsVersion
                : undefined;
            const nowMs = yield* Clock.currentTimeMillis;
            const termsAcceptedAtIso =
              termsAcceptedVersion !== undefined
                ? DateTime.formatIso(DateTime.makeUnsafe(nowMs))
                : undefined;
            const termsAcceptanceMeta =
              termsAcceptedVersion !== undefined && termsAcceptedAtIso !== undefined
                ? {
                    termsAcceptedAtIso,
                    termsAcceptedVersion,
                  }
                : {};
            const priceIdOpt = resolveStripePriceId(config, body.tier);

            if (Option.isNone(priceIdOpt)) {
              return HttpServerResponse.jsonUnsafe(
                { error: `Stripe price ID for "${body.tier}" tier is not configured` },
                { status: 503 },
              );
            }

            const successUrl = resolveSafeAppRedirectUrl(body.successUrl, {
              fallbackPath: `/${encodeURIComponent(workspaceId)}/settings/billing?checkout=success`,
              appUrl: config.appUrl,
            });
            const cancelUrl = resolveSafeAppRedirectUrl(body.cancelUrl, {
              fallbackPath: `/${encodeURIComponent(workspaceId)}/settings/billing?checkout=cancelled`,
              appUrl: config.appUrl,
            });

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
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe(
                    { error: `Failed to count connected accounts: ${error.reason}` },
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
                ...termsAcceptanceMeta,
                tier: body.tier,
                workspaceId,
              });

              if (planSwitch !== null) {
                return HttpServerResponse.jsonUnsafe(planSwitch);
              }
            }

            // One page at a time: a workspace with two open pages can pay for two subscriptions.
            const session = yield* oneAtATime(
              workspaceId,
              Effect.gen(function* () {
                const alreadyPaid = yield* closeLatestCheckout(workspaceId).pipe(
                  Effect.provide(activeStripeCreds),
                  Effect.provideService(HttpClient.HttpClient, publicHttp.client),
                  Effect.mapError((error) =>
                    HttpServerResponse.jsonUnsafe(
                      { error: `Failed to close the earlier Stripe Checkout: ${String(error)}` },
                      { status: 502 },
                    ),
                  ),
                );
                if (alreadyPaid !== null) {
                  return yield* Effect.fail(
                    HttpServerResponse.jsonUnsafe(
                      {
                        error:
                          "This workspace already paid for a plan. It appears here within a few minutes, so you don't need to pay again.",
                      },
                      { status: 409 },
                    ),
                  );
                }

                const created = yield* CreateCheckoutSession({
                  cancel_url: cancelUrl,
                  client_reference_id: workspaceId,
                  ...(existingCustomerId !== null ? { customer: existingCustomerId } : {}),
                  line_items: [{ price: priceIdOpt.value, quantity }],
                  // Stripe is the merchant of record: it charges, files and pays sales tax and VAT in 80+
                  // countries. It sets the currency, tax and address options, and refuses them from us.
                  managed_payments: { enabled: true },
                  metadata: {
                    planTier: body.tier,
                    ...termsAcceptanceMeta,
                    workspaceId,
                  },
                  mode: "subscription",
                  subscription_data: {
                    metadata: {
                      planTier: body.tier,
                      ...termsAcceptanceMeta,
                      workspaceId,
                    },
                  },
                  success_url: successUrl,
                }).pipe(
                  Effect.provide(activeStripeCreds),
                  Effect.provideService(HttpClient.HttpClient, publicHttp.client),
                  Effect.mapError((error) =>
                    HttpServerResponse.jsonUnsafe(
                      { error: `Stripe Checkout session creation failed: ${String(error)}` },
                      { status: 502 },
                    ),
                  ),
                );

                yield* recordOwnerAudit({
                  action: CHECKOUT_STARTED_ACTION,
                  category: "workspace",
                  metadata: {
                    sessionId: created.id,
                    ...termsAcceptanceMeta,
                    tier: body.tier,
                  },
                  store,
                  targetId: workspaceId,
                  userId: owner.userId,
                  workspaceId,
                });

                return created;
              }),
            );

            return HttpServerResponse.jsonUnsafe({
              sessionId: session.id,
              url: session.url,
            });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      ),
    );

    // Saves which accounts stay active if the plan shrinks. `AccountLimitsWorker` applies it.
    yield* router.add("POST", "/api/billing/:workspaceId/keep-accounts", (request) =>
      Effect.gen(function* () {
        const { workspaceId = "" } = yield* HttpRouter.params;
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, KeepAccountsRequestSchema);

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            yield* store
              .setKeptAccounts(workspaceId, body.accountIds)
              .pipe(
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe(
                    { error: `Failed to save the accounts to keep: ${error.reason}` },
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
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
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

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const returnUrl = resolveSafeAppRedirectUrl(body.returnUrl, {
              fallbackPath: `/${encodeURIComponent(workspaceId)}/settings/billing`,
              appUrl: config.appUrl,
            });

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
              Effect.mapError((error) =>
                HttpServerResponse.jsonUnsafe(
                  { error: `Stripe Billing Portal creation failed: ${String(error)}` },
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
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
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

          return yield* oneAtATime(
            workspaceId,
            Effect.gen(function* () {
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
              // 500 on store error) so proof of dispatch survives Day-14 Stripe outages and retries.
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

              const { refundedAmounts, refundedCents, refundIds } = yield* undoStripeSubscription({
                customerId,
                isEnded: alreadyCanceledInStripe,
                reason: "withdrawal",
                referenceId: target.referenceId,
                subscribedAt,
                subscriptionId: target.existingSubscriptionId,
                workspaceId,
              }).pipe(
                Effect.provide(activeStripeCreds),
                Effect.provideService(HttpClient.HttpClient, publicHttp.client),
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe(
                    { error: `Stripe could not complete the withdrawal: ${String(error)}` },
                    { status: 502 },
                  ),
                ),
              );

              const refundedAmountFormatted = formatRefundAmountsForEmail(refundedAmounts);

              // Never inserts, so a workspace erased while Stripe answered stays erased.
              yield* store
                .updateWorkspaceBilling({
                  ...target.billing,
                  boughtAsBusiness: false,
                  stripeSubscriptionId: null,
                  tier: "free",
                })
                .pipe(
                  Effect.mapError((error) =>
                    HttpServerResponse.jsonUnsafe(
                      {
                        error: `Failed to persist downgraded workspace billing state: ${error.reason}`,
                      },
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

              const workspaceName = yield* workspaceDisplayName(workspaceId, workspaceId).pipe(
                Effect.provideService(AuthService, auth),
                Effect.provideContext(
                  Option.match(maybePeal, {
                    onNone: () => Context.empty(),
                    onSome: (peal) => Context.make(PealApi.Client, peal),
                  }),
                ),
              );

              const emailDelivered = yield* sendWithdrawalAcknowledgmentEmail({
                config,
                consumerEmail,
                consumerName,
                currentPlanTier: target.currentPlanTier,
                maybeMailer,
                referenceId: target.referenceId,
                refundedAmountFormatted,
                refundedCents,
                store,
                subscriptionId: target.existingSubscriptionId,
                userId: owner.userId,
                withdrawnAtIso: target.declarationAtIso,
                workspaceId,
                workspaceName,
              });

              yield* recordOwnerAudit({
                action: WITHDRAWN_ACTION,
                category: "workspace",
                metadata: {
                  consumerEmail,
                  consumerName,
                  emailDelivered: String(emailDelivered),
                  referenceId: target.referenceId,
                  refundedAmount: refundedAmountFormatted,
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
                refundedAmountFormatted,
                refundedAmounts,
                refundedCents,
                refundIds,
                subscriptionId: target.existingSubscriptionId,
                withdrawnAtIso: target.declarationAtIso,
              });
            }),
          );
        }).pipe(
          Effect.catch((response) => Effect.succeed(response)),
          withServices,
        ),
      ),
    );
  }),
);
