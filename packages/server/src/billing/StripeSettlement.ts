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
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** Marks the invoices Peal creates here, so an interrupted settlement can be finished later. */
const SETTLEMENT_METADATA_KEY = "pealFinalSettlement";

/** Stripe puts at most 250 pending items on one invoice, so this covers 5,000 X posts per try. */
const MAX_SETTLEMENT_INVOICES = 20;

/** The customer has more pending items than one try invoices. The next try continues from there. */
export class StripeSettlementUnfinished extends Schema.TaggedError<
  StripeSettlementUnfinished,
  { readonly brand: unique symbol }
>()("StripeSettlementUnfinished", {
  reason: Schema.String,
}) {}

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

/**
 * Stripe also refuses a request because another one holds the same object or idempotency key. Those
 * answers can carry the type `invalid_request_error`, so the status and the code decide, not the tag.
 */
const isWorthRetrying = (error: StripeOpError): boolean => {
  if (
    isTransientError(error) ||
    error._tag === "Conflict" ||
    error._tag === "IdempotencyError" ||
    ("code" in error && error.code === "idempotency_key_in_use")
  ) {
    return true;
  }

  return (
    (error._tag === "InvalidRequestError" || error._tag === "UnknownStripeError") &&
    (error.status === 409 || error.status === 429)
  );
};

export interface EndedStripeSubscription {
  readonly customerId: string | null;
  /** When the subscription ended, in seconds since the Unix epoch. */
  readonly endedAt: number | null;
  readonly id: string;
}

/**
 * Ends a subscription now and returns it, or `null` when Stripe no longer knows it. Its final
 * invoice carries pending plan-change charges, which Stripe otherwise deletes. The unused part of
 * the period is not credited, as the terms of service say.
 */
export const cancelStripeSubscriptionNow = (
  subscriptionId: string,
): Effect.Effect<EndedStripeSubscription | null, StripeOpError, StripeOpContext> =>
  DeleteSubscription({
    invoice_now: true,
    prorate: false,
    subscription_exposed_id: subscriptionId,
  }).pipe(
    // A canceled subscription can still be read, so a retry finds its customer and end date again.
    Effect.catchIf(isStripeAlreadyGoneError, () =>
      GetSubscription({ subscription_exposed_id: subscriptionId }),
    ),
    Effect.map((ended) => ({
      customerId: Predicate.isString(ended.customer)
        ? ended.customer
        : (ended.customer?.id ?? null),
      endedAt: ended.ended_at,
      id: subscriptionId,
    })),
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
  );

const invoiceSubscriptionId = (invoice: Invoice): string | null => {
  const subscription = invoice.parent?.subscription_details?.subscription;

  return Predicate.isString(subscription) ? subscription : (subscription?.id ?? null);
};

/**
 * Picks the unpaid invoices of an ended subscription that pay for service Peal gave.
 *
 * Peal never grants an upgrade whose invoice is unpaid, so that invoice is not due. Neither is
 * anything Stripe billed for the higher plan between it and the end of the subscription.
 */
const invoicesDueFor = (
  subscription: EndedStripeSubscription,
  unpaidInvoices: readonly Invoice[],
): readonly Invoice[] => {
  const invoices = unpaidInvoices.filter(
    (invoice) => invoiceSubscriptionId(invoice) === subscription.id,
  );
  const endedAt = subscription.endedAt ?? Number.POSITIVE_INFINITY;
  const unpaidUpgradeAt = invoices
    .filter((invoice) => invoice.billing_reason === "subscription_update")
    .reduce((earliest, invoice) => Math.min(earliest, invoice.created), endedAt);

  return invoices.filter(
    (invoice) => !(invoice.created >= unpaidUpgradeAt && invoice.created < endedAt),
  );
};

/**
 * Charges what a customer still owes before Peal lets go of the subscription or the card:
 * pending X usage, unpaid invoices of `endedSubscription`, and earlier settlements that were
 * interrupted.
 *
 * Safe to repeat: Stripe puts a pending item on one invoice only and never charges a paid invoice
 * again, and invoices left half done are picked up again. Fails only when a later try can work. A
 * declined card leaves the invoice open in Stripe, so an unpaid bill never blocks a cancellation, a
 * card removal or an erasure.
 */
export const settleStripeBalance = (input: {
  readonly customerId: string;
  readonly endedSubscription: EndedStripeSubscription | null;
  readonly workspaceId: string;
}): Effect.Effect<void, StripeOpError | StripeSettlementUnfinished, StripeOpContext> => {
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

  /** Returns `false` when items are still pending after the most invoices one try may create. */
  const invoicePendingItems = (cardId: string) =>
    Effect.gen(function* () {
      let previousInvoiceId = "none";

      for (let created = 0; ; created += 1) {
        const pending = yield* GetInvoiceitems({
          customer: input.customerId,
          limit: 1,
          pending: true,
        });
        const newestItemId = pending.data?.[0]?.id;
        if (newestItemId === undefined) {
          return true;
        }
        if (created === MAX_SETTLEMENT_INVOICES) {
          return false;
        }

        // Settlements running at once send the same key and share the invoice. The minute gives a
        // later try a new key, because Stripe replays a stored server error for a whole day.
        const minute = Math.floor((yield* Clock.currentTimeMillis) / 60_000);
        const invoice = yield* CreateInvoice({
          auto_advance: true,
          currency: "usd",
          customer: input.customerId,
          default_payment_method: cardId,
          idempotencyKey: `final-settlement:${newestItemId}:${previousInvoiceId}:${String(minute)}`,
          metadata: { [SETTLEMENT_METADATA_KEY]: "true", workspaceId: input.workspaceId },
          pending_invoice_items_behavior: "include",
        }).pipe(
          Effect.catch((error) =>
            leaveUnpaid(null)(error).pipe(Effect.andThen(Effect.succeed(null))),
          ),
        );

        // An invoice that took no item means Stripe will not bill the rest, so another won't either.
        if (invoice?.id === undefined || invoice.lines?.data?.length === 0) {
          return true;
        }
        previousInvoiceId = invoice.id;
      }
    });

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
        Effect.catchIf(
          (error) => error._tag === "InvalidRequestError" && !isWorthRetrying(error),
          () => CreateInvoicePay({ invoice: invoiceId, payment_method: cardId }),
        ),
      );
    }).pipe(Effect.catch(leaveUnpaid(invoice.id ?? null)));

  const settle = Effect.gen(function* () {
    const cards = yield* GetCustomerPaymentMethods({ customer: input.customerId, limit: 1 });
    const cardId = cards.data?.[0]?.id;
    if (cardId === undefined) {
      return true;
    }

    const allInvoiced = yield* invoicePendingItems(cardId);

    const [drafts, open] = yield* Effect.all(
      [
        GetInvoices({ customer: input.customerId, limit: 100, status: "draft" }),
        GetInvoices({ customer: input.customerId, limit: 100, status: "open" }),
      ],
      { concurrency: 2 },
    );
    const unpaid = [...(drafts.data ?? []), ...(open.data ?? [])];
    yield* Effect.forEach(
      [
        ...unpaid.filter((invoice) => invoice.metadata?.[SETTLEMENT_METADATA_KEY] !== undefined),
        ...(input.endedSubscription === null
          ? []
          : invoicesDueFor(input.endedSubscription, unpaid)),
      ],
      (invoice) => collect(invoice, cardId),
      { concurrency: 1, discard: true },
    );

    return allInvoiced;
  }).pipe(
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(true)),
    Effect.catch((error) => leaveUnpaid(null)(error).pipe(Effect.andThen(Effect.succeed(true)))),
  );

  return settle.pipe(
    Effect.flatMap((allInvoiced) =>
      allInvoiced
        ? Effect.void
        : Effect.fail(
            new StripeSettlementUnfinished({
              reason: `More than ${String(MAX_SETTLEMENT_INVOICES)} invoices are needed`,
            }),
          ),
    ),
  );
};
