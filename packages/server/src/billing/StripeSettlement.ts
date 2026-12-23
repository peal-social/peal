import { isTransientError } from "@distilled.cloud/core/category";
import type { StripeOpContext, StripeOpError } from "@distilled.cloud/stripe";
import type { Invoice } from "@distilled.cloud/stripe/stripe";
import {
  CreateInvoice,
  CreateInvoiceFinalize,
  CreateInvoicePay,
  DeleteSubscription,
  GetCustomerPaymentMethods,
  GetInvoiceitems,
  GetInvoices,
} from "@distilled.cloud/stripe/stripe";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

/** Marks the invoices Peal creates here, so an interrupted settlement can be finished later. */
const SETTLEMENT_METADATA_KEY = "pealFinalSettlement";

/**
 * Returns `true` when a Stripe API error indicates the target subscription, customer, or
 * payment method is already deleted/missing/canceled so idempotent cleanup retries never poison
 * policy redelivery or GDPR erasure queues.
 */
export const isStripeAlreadyGoneError = (error: StripeOpError): boolean => {
  if (error._tag === "NotFound") {
    return true;
  }

  if (
    error._tag === "InvalidRequestError" &&
    (error.code === "resource_missing" || error.status === 404)
  ) {
    return true;
  }

  const normalized = String(error).toLowerCase();

  return (
    normalized.includes("no such subscription") ||
    normalized.includes("no such customer") ||
    normalized.includes("no such payment_method") ||
    normalized.includes("already canceled") ||
    normalized.includes("already been canceled")
  );
};

/** `409 Conflict` means another request holds the object right now, so a later try can work. */
const isWorthRetrying = (error: StripeOpError): boolean =>
  isTransientError(error) || error._tag === "Conflict";

/**
 * Ends a subscription now. Its final invoice carries pending plan-change charges, which Stripe
 * otherwise deletes. The unused part of the period is not credited, as the terms of service say.
 */
export const cancelStripeSubscriptionNow = (
  subscriptionId: string,
): Effect.Effect<void, StripeOpError, StripeOpContext> =>
  DeleteSubscription({
    invoice_now: true,
    prorate: false,
    subscription_exposed_id: subscriptionId,
  }).pipe(
    Effect.asVoid,
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
  );

const invoiceSubscriptionId = (invoice: Invoice): string | null => {
  const subscription = invoice.parent?.subscription_details?.subscription;

  return Predicate.isString(subscription) ? subscription : (subscription?.id ?? null);
};

/**
 * Charges what a customer still owes before Peal lets go of the subscription or the card:
 * pending X usage, unpaid invoices of `subscriptionId` when a subscription just ended, and earlier settlements
 * that were interrupted.
 *
 * Safe to repeat: Stripe never charges a paid invoice again, and invoices left half done are picked
 * up again. Fails only when a later try can work. A declined card leaves the invoice open in Stripe,
 * so an unpaid bill never blocks a cancellation, a card removal or an erasure.
 */
export const settleStripeBalance = (input: {
  readonly customerId: string;
  readonly subscriptionId: string | null;
  readonly workspaceId: string;
}): Effect.Effect<void, StripeOpError, StripeOpContext> => {
  const leaveUnpaid = (invoiceId: string | null) => (error: StripeOpError) =>
    isWorthRetrying(error)
      ? Effect.fail(error)
      : Effect.logWarning("Stripe final settlement left an amount unpaid").pipe(
          Effect.annotateLogs({
            errorTag: error._tag,
            ...(invoiceId !== null ? { invoiceId } : {}),
            workspaceId: input.workspaceId,
          }),
        );

  const isDue = (invoice: Invoice): boolean =>
    invoice.metadata?.[SETTLEMENT_METADATA_KEY] !== undefined ||
    (input.subscriptionId !== null && invoiceSubscriptionId(invoice) === input.subscriptionId);

  const collect = (invoice: Invoice, cardId: string) =>
    Effect.gen(function* () {
      const invoiceId = invoice.id;
      if (invoiceId === undefined) {
        return;
      }

      const finalized =
        invoice.status === "draft" ? yield* CreateInvoiceFinalize({ invoice: invoiceId }) : invoice;
      if (finalized.status !== "open") {
        return;
      }

      yield* CreateInvoicePay({ invoice: invoiceId }).pipe(
        // Without a default card on the invoice or its subscription, charge the saved one.
        Effect.catchTag("InvalidRequestError", () =>
          CreateInvoicePay({ invoice: invoiceId, payment_method: cardId }),
        ),
      );
    }).pipe(Effect.catch(leaveUnpaid(invoice.id ?? null)));

  return Effect.gen(function* () {
    const cards = yield* GetCustomerPaymentMethods({ customer: input.customerId, limit: 1 });
    const cardId = cards.data?.[0]?.id;
    if (cardId === undefined) {
      return;
    }

    const pending = yield* GetInvoiceitems({
      customer: input.customerId,
      limit: 1,
      pending: true,
    });
    const newestItemId = pending.data?.[0]?.id;
    if (newestItemId !== undefined) {
      yield* CreateInvoice({
        auto_advance: true,
        currency: "usd",
        customer: input.customerId,
        default_payment_method: cardId,
        // Two settlements running at once see the same newest item and get the same invoice.
        idempotencyKey: `final-settlement:${newestItemId}`,
        metadata: { [SETTLEMENT_METADATA_KEY]: "true", workspaceId: input.workspaceId },
        pending_invoice_items_behavior: "include",
      }).pipe(Effect.catch(leaveUnpaid(null)));
    }

    const [drafts, open] = yield* Effect.all(
      [
        GetInvoices({ customer: input.customerId, limit: 100, status: "draft" }),
        GetInvoices({ customer: input.customerId, limit: 100, status: "open" }),
      ],
      { concurrency: 2 },
    );
    yield* Effect.forEach(
      [...(drafts.data ?? []), ...(open.data ?? [])].filter(isDue),
      (invoice) => collect(invoice, cardId),
      { concurrency: 1, discard: true },
    );
  }).pipe(
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
    Effect.catch(leaveUnpaid(null)),
  );
};
