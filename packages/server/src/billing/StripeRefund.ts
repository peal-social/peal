import type { StripeOpContext, StripeOpError } from "@distilled.cloud/stripe";
import type { Invoice, InvoicePayment } from "@distilled.cloud/stripe/stripe";
import {
  CreateRefund,
  DeleteSubscription,
  GetInvoicePayments,
  GetInvoices,
  GetRefunds,
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import * as Effect from "effect/Effect";
import {
  dropStripeBalance,
  idOf,
  isStripeAlreadyGoneError,
  isTerminalSubscriptionStatus,
  REFUNDED_AS_EXTRA,
} from "./StripeSettlement.ts";

export interface StripeSubscriptionRefund {
  readonly refundedCents: number;
  readonly refundIds: readonly string[];
}

const isStripeAlreadyRefundedError = (error: StripeOpError): boolean => {
  if (error._tag === "InvalidRequestError" && error.code === "charge_already_refunded") {
    return true;
  }

  return String(error).toLowerCase().includes("already been refunded");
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
    const pi = idOf(item.payment.payment_intent);
    if (pi !== null) {
      if (!seen.has(`pi:${pi}`)) {
        seen.add(`pi:${pi}`);
        targets.push({ amountPaid, kind: "payment_intent", ref: pi });
      }
      continue;
    }

    const ch = idOf(item.payment.charge);
    if (ch !== null && !seen.has(`ch:${ch}`)) {
      seen.add(`ch:${ch}`);
      targets.push({ amountPaid, kind: "charge", ref: ch });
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

      return succeeded.length === 0
        ? { refundedCents: target.amountPaid, refundIds: [] }
        : {
            refundedCents: succeeded.reduce((sum, refund) => sum + refund.amount, 0),
            refundIds: succeeded.map((refund) => refund.id),
          };
    }),
    Effect.orElseSucceed(() => ({ refundedCents: target.amountPaid, refundIds: [] })),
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
    Effect.map((refund) => ({ refundedCents: refund.amount, refundIds: [refund.id] })),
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
      refundedCents: refunds.reduce((sum, refund) => sum + refund.refundedCents, 0),
      refundIds: refunds.flatMap((refund) => refund.refundIds),
    };
  });

/**
 * Undoes a subscription: gives back every payment, leaves nothing to charge or to use on a later
 * invoice, and ends it. Safe to repeat after a failure.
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
    // The end of a subscription charges what is left, so nothing may be left by then.
    if (customerId !== null) {
      yield* dropStripeBalance({ customerId, subscribedAt, subscriptionId });
    }
    if (!input.isEnded) {
      yield* DeleteSubscription({
        ...(input.reason === "extra_subscription"
          ? { cancellation_details: { comment: REFUNDED_AS_EXTRA } }
          : {}),
        subscription_exposed_id: subscriptionId,
      }).pipe(Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void));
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
