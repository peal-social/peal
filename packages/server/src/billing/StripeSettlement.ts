import type { StripeOpContext, StripeOpError } from "@distilled.cloud/stripe";
import type { CustomerBalanceTransaction, Invoice } from "@distilled.cloud/stripe/stripe";
import {
  CreateCustomerBalanceTransaction,
  CreateInvoiceFinalize,
  CreateInvoiceVoid,
  DeleteInvoiceitem,
  DeleteSubscription,
  GetCustomerBalanceTransactions,
  GetInvoiceitems,
  GetInvoices,
  GetSubscriptions,
} from "@distilled.cloud/stripe/stripe";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

/** Marks the credit Peal corrected, with the ID of the subscription it belonged to. */
const CREDIT_METADATA_KEY = "pealRefundedSubscription";

/** Set on a subscription Peal refunded because the workspace already had one, or was gone. */
export const REFUNDED_AS_EXTRA = "Refunded by Peal: this workspace could not use the subscription.";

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

export const isTerminalSubscriptionStatus = (status: string | undefined): boolean =>
  status === "canceled" || status === "incomplete_expired";

export const idOf = (
  reference: string | { readonly id?: string | undefined } | null | undefined,
): string | null => (Predicate.isString(reference) ? reference : (reference?.id ?? null));

/**
 * Ends a subscription now without a charge: Stripe deletes the pending plan-change charges and stops
 * collecting the open invoices. The unused part of the period is not credited, as the terms of
 * service say. Safe to repeat.
 */
export const cancelStripeSubscriptionNow = (
  subscriptionId: string,
): Effect.Effect<void, StripeOpError, StripeOpContext> =>
  DeleteSubscription({
    invoice_now: false,
    prorate: false,
    subscription_exposed_id: subscriptionId,
  }).pipe(
    Effect.asVoid,
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
  );

/** Finds the subscription a customer still has when their billing row names none. */
export const findLiveStripeSubscription = (
  customerId: string,
): Effect.Effect<string | null, StripeOpError, StripeOpContext> =>
  GetSubscriptions({ customer: customerId, limit: 100, status: "all" }).pipe(
    Effect.map(
      (listed) =>
        listed.data?.find((subscription) => !isTerminalSubscriptionStatus(subscription.status))
          ?.id ?? null,
    ),
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
  );

/** The invoices of a subscription, newest first. */
const listSubscriptionInvoices = (subscriptionId: string) =>
  GetInvoices({ limit: 100, subscription: subscriptionId }).pipe(
    Effect.map((listed): readonly Invoice[] => listed.data ?? []),
  );

const isUnpaid = (invoice: Invoice): boolean =>
  invoice.status !== "paid" && invoice.status !== "void";

/**
 * A first payment or a renewal the customer paid in full, whatever happened before it. One that a
 * Stripe credit helped to pay does not count, because the credit can be for a plan never paid.
 */
const startsPaidPeriod = (invoice: Invoice): boolean =>
  invoice.status === "paid" &&
  invoice.amount_paid > 0 &&
  invoice.amount_paid >= invoice.total &&
  (invoice.billing_reason === "subscription_create" ||
    invoice.billing_reason === "subscription_cycle");

/**
 * - `owing`: an invoice since the last paid period began is unpaid.
 * - `nothingOwed`: none is, but the newest was voided, so nobody paid for the plan it billed.
 * - `paidUp`: the customer paid for the plan the subscription is on now.
 */
type StripeInvoiceStanding = "nothingOwed" | "owing" | "paidUp";

/**
 * Tells from its invoices where a subscription stands. The subscription status alone does not say
 * so. Stripe reports `active` while a charge is still running, and again after a credit for a plan
 * that was never paid.
 */
export const readStripeInvoiceStanding = (
  subscriptionId: string,
): Effect.Effect<StripeInvoiceStanding, StripeOpError, StripeOpContext> =>
  listSubscriptionInvoices(subscriptionId).pipe(
    Effect.map((invoices) => {
      const [newest] = invoices;
      const paidPeriod = invoices.findIndex(startsPaidPeriod);
      const current = paidPeriod === -1 ? invoices : invoices.slice(0, paidPeriod);
      if (current.some(isUnpaid)) {
        return "owing";
      }

      return newest?.status === "void" ? "nothingOwed" : "paidUp";
    }),
  );

/** Cancels a bill nobody has to pay. Stripe only voids an invoice once it is finalized. */
const voidInvoice = (invoiceId: string, status: Invoice["status"]) =>
  Effect.gen(function* () {
    if (status === "draft") {
      yield* CreateInvoiceFinalize({ auto_advance: false, invoice: invoiceId });
    }
    yield* CreateInvoiceVoid({ invoice: invoiceId });
  });

/** Reads every page of a Stripe list. */
const collectPages = <A extends { readonly id: string }, E, R>(
  readPage: (after: {
    readonly starting_after?: string;
  }) => Effect.Effect<
    { readonly data?: readonly A[] | undefined; readonly has_more?: boolean | undefined },
    E,
    R
  >,
): Effect.Effect<readonly A[], E, R> =>
  Effect.gen(function* () {
    const collected: A[] = [];
    let startingAfter: string | undefined;

    do {
      const page = yield* readPage(
        startingAfter !== undefined ? { starting_after: startingAfter } : {},
      );
      const items = page.data ?? [];
      collected.push(...items);
      startingAfter = page.has_more === true ? items.at(-1)?.id : undefined;
    } while (startingAfter !== undefined);

    return collected;
  });

/**
 * Lists the items billed since a subscription started that are not on an invoice yet, except those
 * of another subscription.
 */
const listPendingItemIds = (input: {
  readonly customerId: string;
  readonly subscribedAt: number;
  readonly subscriptionId: string;
}) =>
  collectPages((after) =>
    GetInvoiceitems({ customer: input.customerId, limit: 100, pending: true, ...after }),
  ).pipe(
    Effect.map((items) =>
      items
        .filter(
          (item) =>
            item.date >= input.subscribedAt &&
            (item.parent?.subscription_details?.subscription ?? input.subscriptionId) ===
              input.subscriptionId,
        )
        .map((item) => item.id),
    ),
  );

/** Whether a subscription caused this change to the balance, through an invoice or its payment. */
const isBalanceChangeOf =
  (subscriptionId: string, invoiceIds: ReadonlySet<string>) =>
  (change: CustomerBalanceTransaction): boolean => {
    const checkout = change.checkout_session;
    const paidFor = Predicate.isString(checkout) ? null : idOf(checkout?.subscription);

    return (
      invoiceIds.has(idOf(change.invoice) ?? "") ||
      paidFor === subscriptionId ||
      change.metadata?.[CREDIT_METADATA_KEY] === subscriptionId
    );
  };

/**
 * Leaves the customer's credit in Stripe as if the subscription had never been invoiced. A move to a
 * smaller plan adds credit, and credit pays part of later invoices. Refunds touch neither, so without
 * this the customer keeps credit for money they got back, or loses credit they had before.
 *
 * The correction carries the subscription ID, so a second run counts it and changes nothing.
 */
const restoreStripeCredit = (input: {
  readonly customerId: string;
  readonly invoiceIds: ReadonlySet<string>;
  readonly subscribedAt: number;
  readonly subscriptionId: string;
}) =>
  Effect.gen(function* () {
    const changes = yield* collectPages((after) =>
      GetCustomerBalanceTransactions({
        // Stripe can add a Checkout payment to the balance just before the subscription starts.
        created: { gte: input.subscribedAt - 86_400 },
        customer: input.customerId,
        expand: ["data.checkout_session"],
        limit: 100,
        ...after,
      }),
    );
    const sumByCurrency = new Map<string, number>();
    for (const change of changes.filter(
      isBalanceChangeOf(input.subscriptionId, input.invoiceIds),
    )) {
      sumByCurrency.set(change.currency, (sumByCurrency.get(change.currency) ?? 0) + change.amount);
    }

    for (const [currency, amount] of sumByCurrency) {
      if (amount !== 0) {
        yield* CreateCustomerBalanceTransaction({
          amount: -amount,
          currency,
          customer: input.customerId,
          description: "Peal refunded this subscription",
          idempotencyKey: `restore-credit:${input.subscriptionId}:${currency}:${String(amount)}`,
          metadata: { [CREDIT_METADATA_KEY]: input.subscriptionId },
        });
      }
    }
  });

/**
 * Cancels what is still unpaid on a subscription Peal refunds, and the credit it left: its open
 * invoices, the pending items added since it started and its changes to the balance. Stripe would
 * put those items on a later invoice. What the customer owes from before the subscription stays due.
 */
export const dropStripeBalance = (input: {
  readonly customerId: string;
  /** When the subscription started, in seconds since the Unix epoch. */
  readonly subscribedAt: number;
  readonly subscriptionId: string;
}): Effect.Effect<void, StripeOpError, StripeOpContext> =>
  Effect.gen(function* () {
    const invoices = yield* listSubscriptionInvoices(input.subscriptionId);
    yield* Effect.forEach(
      invoices.filter((invoice) => invoice.status === "draft" || invoice.status === "open"),
      (invoice) =>
        invoice.id === undefined ? Effect.void : voidInvoice(invoice.id, invoice.status),
      { concurrency: 1, discard: true },
    );

    const itemIds = yield* listPendingItemIds(input);
    yield* Effect.forEach(
      itemIds,
      (itemId) =>
        DeleteInvoiceitem({ invoiceitem: itemId }).pipe(
          Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
        ),
      { concurrency: 4, discard: true },
    );
    yield* restoreStripeCredit({
      ...input,
      invoiceIds: new Set(invoices.flatMap((invoice) => invoice.id ?? [])),
    });
  }).pipe(Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void));
