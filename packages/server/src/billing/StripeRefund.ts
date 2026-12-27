import type { StripeOpContext, StripeOpError } from "@distilled.cloud/stripe";
import type { Invoice, InvoicePayment, Refund } from "@distilled.cloud/stripe/stripe";
import {
  CreateRefund,
  DeleteSubscription,
  GetInvoicePayments,
  GetInvoices,
  GetRefunds,
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import {
  dropStripeBalance,
  idOf,
  isStripeAlreadyGoneError,
  isTerminalSubscriptionStatus,
  REFUNDED_AS_EXTRA,
} from "./StripeSettlement.ts";

export interface RefundCurrencyAmount {
  readonly amount: number;
  readonly currency: string;
}

export interface StripeSubscriptionRefund {
  readonly refundedAmounts: readonly RefundCurrencyAmount[];
  readonly refundedCents: number;
  readonly refundIds: readonly string[];
}

/** Stripe zero-decimal ISO-4217 currencies (amounts are whole units, not hundredths). */
const STRIPE_ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

/** Stripe three-decimal ISO-4217 currencies (amounts are thousandths). */
const STRIPE_THREE_DECIMAL_CURRENCIES = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

const normalizeCurrencyCode = (raw: string | null | undefined, fallback = "USD"): string => {
  const normalized = raw?.trim().toUpperCase() ?? "";

  return normalized.length === 3 ? normalized : fallback;
};

const formatSingleRefundAmount = ({ amount, currency }: RefundCurrencyAmount): string => {
  const code = normalizeCurrencyCode(currency);

  if (STRIPE_ZERO_DECIMAL_CURRENCIES.has(code)) {
    return `${code} ${String(Math.round(amount))}`;
  }

  if (STRIPE_THREE_DECIMAL_CURRENCIES.has(code)) {
    return `${code} ${(amount / 1000).toFixed(3)}`;
  }

  if (code === "USD") {
    return `$${(amount / 100).toFixed(2)} USD`;
  }

  return `${code} ${(amount / 100).toFixed(2)}`;
};

/**
 * Formats refunded Stripe minor-unit amounts deterministically per ISO-4217 currency
 * (avoiding locale/ICU drift while handling zero-decimal currencies like JPY/KRW accurately).
 */
export const formatRefundAmountsForEmail = (amounts: readonly RefundCurrencyAmount[]): string => {
  if (Array.isReadonlyArrayEmpty(amounts)) {
    return "$0.00 USD";
  }

  return amounts.map(formatSingleRefundAmount).join(" + ");
};

const mergeRefundAmounts = (
  amounts: readonly RefundCurrencyAmount[],
): readonly RefundCurrencyAmount[] => {
  const totals = new Map<string, number>();

  for (const entry of amounts) {
    const code = normalizeCurrencyCode(entry.currency);
    totals.set(code, (totals.get(code) ?? 0) + entry.amount);
  }

  return globalThis.Array.from(totals.entries(), ([currency, amount]) => ({ amount, currency }));
};

const refundCurrencyAmountOf = (
  refund: Pick<Refund, "amount" | "currency" | "presentment_details">,
  fallbackCurrency: string,
): RefundCurrencyAmount => {
  const presentment = refund.presentment_details;
  if (
    presentment !== undefined &&
    Number.isFinite(presentment.presentment_amount) &&
    presentment.presentment_amount > 0 &&
    presentment.presentment_currency.trim().length === 3
  ) {
    return {
      amount: presentment.presentment_amount,
      currency: normalizeCurrencyCode(presentment.presentment_currency, fallbackCurrency),
    };
  }

  return {
    amount: refund.amount,
    currency: normalizeCurrencyCode(refund.currency, fallbackCurrency),
  };
};

const isStripeAlreadyRefundedError = (error: StripeOpError): boolean => {
  if (error._tag === "InvalidRequestError" && error.code === "charge_already_refunded") {
    return true;
  }

  return String(error).toLowerCase().includes("already been refunded");
};

/**
 * Stripe Managed Payments (merchant of record) can reject direct balance or invoice mutations with
 * a non-retryable 4xx error. Once payment is refunded and the subscription is deleted, those
 * cleanup errors must not block withdrawal completion or leave the subscription active.
 */
const isNonFatalStripeBalanceCleanupError = (error: StripeOpError): boolean =>
  error._tag === "InvalidRequestError" ||
  error._tag === "BadRequest" ||
  error._tag === "Forbidden" ||
  error._tag === "UnprocessableEntity" ||
  error._tag === "NotFound";

interface RefundTarget {
  readonly amountPaid: number;
  readonly currency: string;
  readonly kind: "charge" | "payment_intent";
  readonly ref: string;
}

const extractRefundTargets = (
  payments: readonly InvoicePayment[],
  fallbackInvoiceAmountPaid: number,
  fallbackInvoiceCurrency: string,
): readonly RefundTarget[] => {
  const seen = new Set<string>();
  const targets: RefundTarget[] = [];

  for (const item of payments) {
    if (item.status !== "paid") {
      continue;
    }

    const amountPaid = item.amount_paid ?? fallbackInvoiceAmountPaid;
    const currency = normalizeCurrencyCode(item.currency, fallbackInvoiceCurrency);
    const pi = idOf(item.payment.payment_intent);
    if (pi !== null) {
      if (!seen.has(`pi:${pi}`)) {
        seen.add(`pi:${pi}`);
        targets.push({ amountPaid, currency, kind: "payment_intent", ref: pi });
      }
      continue;
    }

    const ch = idOf(item.payment.charge);
    if (ch !== null && !seen.has(`ch:${ch}`)) {
      seen.add(`ch:${ch}`);
      targets.push({ amountPaid, currency, kind: "charge", ref: ch });
    }
  }

  return targets;
};

const listRefundTotals = (
  target: RefundTarget,
): Effect.Effect<StripeSubscriptionRefund, never, StripeOpContext> =>
  GetRefunds({
    ...(target.kind === "payment_intent" ? { payment_intent: target.ref } : { charge: target.ref }),
    limit: 100,
  }).pipe(
    Effect.map((listed) => {
      const succeeded = listed.data.filter(
        (refund) => refund.status !== "failed" && refund.status !== "canceled",
      );

      return Array.match(succeeded, {
        onEmpty: () => ({
          refundedAmounts: [{ amount: target.amountPaid, currency: target.currency }],
          refundedCents: target.amountPaid,
          refundIds: [],
        }),
        onNonEmpty: (refunds) => ({
          refundedAmounts: mergeRefundAmounts(
            refunds.map((refund) => refundCurrencyAmountOf(refund, target.currency)),
          ),
          refundedCents: refunds.reduce((sum, refund) => sum + refund.amount, 0),
          refundIds: refunds.map((refund) => refund.id),
        }),
      });
    }),
    Effect.orElseSucceed(() => ({
      refundedAmounts: [{ amount: target.amountPaid, currency: target.currency }],
      refundedCents: target.amountPaid,
      refundIds: [],
    })),
  );

interface RefundedSubscription {
  readonly subscriptionId: string;
  readonly workspaceId: string;
}

type RefundInput = RefundedSubscription &
  (
    | { readonly reason: "extra_subscription" }
    /** `referenceId` names the withdrawal, and stays the same when it is tried again. */
    | { readonly reason: "withdrawal"; readonly referenceId: string }
  );

const REFUND_LABELS = {
  extra_subscription: { key: "extra", metadata: "extra_subscription", reason: "duplicate" },
  withdrawal: {
    key: "withdraw",
    metadata: "eu_14_day_withdrawal",
    reason: "requested_by_customer",
  },
} as const;

const listPaymentsToRefund = (
  invoice: Invoice,
): Effect.Effect<readonly RefundTarget[], StripeOpError, StripeOpContext> =>
  GetInvoicePayments({ invoice: invoice.id, limit: 100, status: "paid" }).pipe(
    Effect.map((listed): readonly InvoicePayment[] => listed.data),
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed([])),
    Effect.map((listed) =>
      extractRefundTargets(
        listed.length > 0 ? listed : (invoice.payments?.data ?? []),
        invoice.amount_paid,
        normalizeCurrencyCode(invoice.currency),
      ),
    ),
  );

/**
 * Refunds a payment once. Several webhooks and an erasure can refund the same one, and Stripe refuses
 * an idempotency key it has seen with another body. So the body holds nothing about who asks.
 */
const refundPayment = (
  input: RefundInput,
  target: RefundTarget,
): Effect.Effect<StripeSubscriptionRefund, StripeOpError, StripeOpContext> => {
  const { key, metadata, reason } = REFUND_LABELS[input.reason];

  return CreateRefund({
    ...(target.kind === "payment_intent" ? { payment_intent: target.ref } : { charge: target.ref }),
    idempotencyKey: `${key}:${input.workspaceId}:${input.subscriptionId}:${target.ref}`,
    metadata: {
      reason: metadata,
      ...(input.reason === "withdrawal" ? { referenceId: input.referenceId } : {}),
      workspaceId: input.workspaceId,
    },
    reason,
  }).pipe(
    Effect.map((refund) => ({
      refundedAmounts: [refundCurrencyAmountOf(refund, target.currency)],
      refundedCents: refund.amount,
      refundIds: [refund.id],
    })),
    Effect.catchIf(isStripeAlreadyRefundedError, () => listRefundTotals(target)),
  );
};

const refundPayments = (
  input: RefundInput,
): Effect.Effect<StripeSubscriptionRefund, StripeOpError, StripeOpContext> =>
  Effect.gen(function* () {
    const invoices = yield* GetInvoices({
      limit: 100,
      status: "paid",
      subscription: input.subscriptionId,
    });
    const targets = yield* Effect.forEach(
      invoices.data.filter((invoice) => invoice.amount_paid > 0),
      listPaymentsToRefund,
      { concurrency: 1 },
    );
    const refunds = yield* Effect.forEach(
      targets.flat(),
      (target) => refundPayment(input, target),
      { concurrency: 1 },
    );

    return {
      refundedAmounts: mergeRefundAmounts(refunds.flatMap((refund) => refund.refundedAmounts)),
      refundedCents: refunds.reduce((sum, refund) => sum + refund.refundedCents, 0),
      refundIds: refunds.flatMap((refund) => refund.refundIds),
    };
  });

/**
 * Undoes a subscription: gives back every payment, ends the subscription immediately so it can
 * never stay active after a refund, and then cleans up any unpaid invoices or balance credits.
 * Safe to repeat after a failure.
 */
export const undoStripeSubscription = (
  input: RefundInput & {
    readonly customerId: string | null;
    readonly isEnded: boolean;
    /** When the subscription started, in seconds since the Unix epoch. */
    readonly subscribedAt: number;
  },
): Effect.Effect<StripeSubscriptionRefund, StripeOpError, StripeOpContext> =>
  Effect.gen(function* () {
    const { customerId, subscribedAt, subscriptionId } = input;
    const refund = yield* refundPayments(input);
    if (!input.isEnded) {
      yield* DeleteSubscription({
        ...(input.reason === "extra_subscription"
          ? { cancellation_details: { comment: REFUNDED_AS_EXTRA } }
          : {}),
        subscription_exposed_id: subscriptionId,
      }).pipe(Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void));
    }
    if (customerId !== null) {
      yield* dropStripeBalance({ customerId, subscribedAt, subscriptionId }).pipe(
        Effect.catchIf(isNonFatalStripeBalanceCleanupError, (error) =>
          Effect.logWarning(
            "Skipping non-fatal Stripe balance cleanup error after subscription cancellation and refund",
          ).pipe(
            Effect.annotateLogs({
              error: String(error),
              subscriptionId,
              workspaceId: input.workspaceId,
            }),
          ),
        ),
      );
    }

    return refund;
  });

/**
 * Ends and refunds a subscription its workspace has no use for. Nobody could cancel it from Peal, so
 * it would be charged every month. One that ended earlier is left alone, unless Peal ended it here:
 * a payment that was still running can arrive after that.
 */
export const undoExtraStripeSubscription = (
  input: RefundedSubscription,
): Effect.Effect<void, StripeOpError, StripeOpContext> =>
  Effect.gen(function* () {
    const { subscriptionId, workspaceId } = input;
    const extra = yield* GetSubscription({ subscription_exposed_id: subscriptionId });
    const isEnded = isTerminalSubscriptionStatus(extra.status);
    if (isEnded && extra.cancellation_details?.comment !== REFUNDED_AS_EXTRA) {
      return;
    }

    yield* undoStripeSubscription({
      ...input,
      customerId: idOf(extra.customer),
      isEnded,
      reason: "extra_subscription",
      subscribedAt: extra.created,
    });
    yield* Effect.logWarning("Refunded a Stripe subscription its workspace cannot use").pipe(
      Effect.annotateLogs({ subscriptionId, workspaceId }),
    );
  }).pipe(Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void));
