import { isTransientError } from "@distilled.cloud/core/category";
import type { StripeOpContext, StripeOpError } from "@distilled.cloud/stripe";
import type { CustomerBalanceTransaction, Invoice } from "@distilled.cloud/stripe/stripe";
import {
  CreateCustomerBalanceTransaction,
  CreateInvoice,
  CreateInvoiceFinalize,
  CreateInvoiceitem,
  CreateInvoicePay,
  CreateInvoiceVoid,
  DeleteInvoiceitem,
  DeleteSubscription,
  GetCustomer,
  GetCustomerBalanceTransactions,
  GetCustomerPaymentMethods,
  GetInvoiceitems,
  GetInvoiceLines,
  GetInvoices,
  GetSubscription,
  GetSubscriptions,
} from "@distilled.cloud/stripe/stripe";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** Marks the invoices Peal creates here, so an interrupted settlement can be finished later. */
const SETTLEMENT_METADATA_KEY = "pealFinalSettlement";

/** Marks the credit Peal corrected, with the ID of the subscription it belonged to. */
const CREDIT_METADATA_KEY = "pealRefundedSubscription";

/** Set on a subscription Peal refunded because the workspace already had one, or was gone. */
export const REFUNDED_AS_EXTRA = "Refunded by Peal: this workspace could not use the subscription.";

/** Stripe puts at most 250 pending items on one invoice, so this covers 5,000 charges per try. */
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

export const isTerminalSubscriptionStatus = (status: string | undefined): boolean =>
  status === "canceled" || status === "incomplete_expired";

export const idOf = (
  reference: string | { readonly id?: string | undefined } | null | undefined,
): string | null => (Predicate.isString(reference) ? reference : (reference?.id ?? null));

export interface EndedStripeSubscription {
  readonly customerId: string | null;
  /** The card that paid for the plan. */
  readonly defaultCardId: string | null;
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
      customerId: idOf(ended.customer),
      defaultCardId: idOf(ended.default_payment_method),
      endedAt: ended.ended_at,
      id: subscriptionId,
    })),
    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
  );

/**
 * Finds the subscription of a customer whose billing row names none. The webhook that reports the
 * end of a subscription clears the row, even when the settlement after that end was interrupted.
 *
 * Returns `null` when there is none, and when Stripe ended it over failed or disputed payments: that
 * bill stays with Stripe.
 */
export const findStripeSubscriptionToSettle = (
  customerId: string,
): Effect.Effect<string | null, StripeOpError, StripeOpContext> =>
  GetSubscriptions({ customer: customerId, limit: 100, status: "all" }).pipe(
    Effect.map((listed) => {
      const latest = listed.data?.find(
        (subscription) => subscription.cancellation_details?.comment !== REFUNDED_AS_EXTRA,
      );
      const reason = latest?.cancellation_details?.reason;

      return latest === undefined || reason === "payment_failed" || reason === "payment_disputed"
        ? null
        : latest.id;
    }),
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

interface SortedUnpaidInvoices {
  readonly due: readonly Invoice[];
  readonly neverGranted: readonly Invoice[];
}

/**
 * Sorts the unpaid invoices of an ended subscription, oldest first.
 *
 * Peal never grants a first plan or an upgrade whose invoice is unpaid. That invoice is not due, and
 * neither is anything Stripe billed for that plan until the customer paid a whole period or the
 * subscription ended.
 */
const sortUnpaidInvoices =
  (subscriptionEndedAt: number | null) =>
  (newestFirst: readonly Invoice[]): SortedUnpaidInvoices => {
    const endedAt = subscriptionEndedAt ?? Number.POSITIVE_INFINITY;
    const due: Invoice[] = [];
    const neverGranted: Invoice[] = [];
    let isPlanHeld = false;

    for (const invoice of newestFirst.toReversed()) {
      if (invoice.created >= endedAt || startsPaidPeriod(invoice)) {
        isPlanHeld = false;
      } else if (
        (invoice.billing_reason === "subscription_create" ||
          invoice.billing_reason === "subscription_update") &&
        isUnpaid(invoice)
      ) {
        isPlanHeld = true;
      }
      if (invoice.status === "draft" || invoice.status === "open") {
        (isPlanHeld ? neverGranted : due).push(invoice);
      }
    }

    return { due, neverGranted };
  };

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
 * Adds up the X usage on an invoice, from when Peal sold extra X posts. Everything else on it bills
 * the plan.
 */
const usageCentsOn = (invoiceId: string) =>
  collectPages((after) => GetInvoiceLines({ invoice: invoiceId, limit: 100, ...after })).pipe(
    Effect.map((lines) =>
      lines
        .filter((line) => line.parent?.invoice_item_details?.proration === false)
        .reduce((sum, line) => sum + line.amount, 0),
    ),
  );

/**
 * Charges what a customer still owes before Peal lets go of the subscription or the card: pending
 * charges such as extra Scale accounts, unpaid invoices of `endedSubscription`, and earlier
 * settlements that were interrupted. The default card is charged first, then the other saved cards
 * when it is declined.
 *
 * Safe to repeat: Stripe puts a pending item on one invoice only and never charges a paid invoice
 * again, and invoices left half done are picked up again. Fails only when a later try can work. A
 * bill every card declines stays open in Stripe, so it never blocks a cancellation, a card removal
 * or an erasure.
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

  /** The cards to try, in order: the one that pays the plan, the customer's default, the others. */
  const listCards = Effect.gen(function* () {
    const saved = yield* GetCustomerPaymentMethods({ customer: input.customerId, limit: 100 });
    const savedIds = (saved.data ?? []).map((card) => card.id);
    if (savedIds.length <= 1) {
      return savedIds;
    }

    const [customer, subscriptions] = yield* Effect.all(
      [
        GetCustomer({ customer: input.customerId }),
        GetSubscriptions({ customer: input.customerId, limit: 1, status: "all" }),
      ],
      { concurrency: 2 },
    );
    const planCardId =
      input.endedSubscription === null
        ? idOf(subscriptions.data?.[0]?.default_payment_method)
        : input.endedSubscription.defaultCardId;
    const customerCardId =
      "invoice_settings" in customer
        ? idOf(customer.invoice_settings?.default_payment_method)
        : null;
    const defaults = [planCardId, customerCardId].filter(
      (cardId): cardId is string => cardId !== null && savedIds.includes(cardId),
    );

    return [...new Set([...defaults, ...savedIds])];
  });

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

  /**
   * Cancels the bill for a plan Peal never gave. The X usage Stripe put on it is owed all the same,
   * so it goes back to the pending items first.
   */
  const releaseNeverGranted = (invoice: Invoice) =>
    Effect.gen(function* () {
      const invoiceId = invoice.id;
      if (invoiceId === undefined) {
        return;
      }

      const usageCents = yield* usageCentsOn(invoiceId);
      if (usageCents > 0) {
        yield* CreateInvoiceitem({
          amount: usageCents,
          currency: "usd",
          customer: input.customerId,
          description: "Peal X API overage",
          idempotencyKey: `unpaid-upgrade-usage:${invoiceId}`,
          metadata: { workspaceId: input.workspaceId },
        });
      }
      yield* voidInvoice(invoiceId, invoice.status);
    }).pipe(Effect.catch(leaveUnpaid(invoice.id ?? null)));

  const collect = (invoice: Invoice, cardIds: readonly string[]) =>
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

      let refusal: StripeOpError | null = null;
      for (const cardId of cardIds) {
        refusal = yield* CreateInvoicePay({ invoice: invoiceId, payment_method: cardId }).pipe(
          Effect.as(null),
          Effect.catchIf(Predicate.not(isWorthRetrying), (error) => Effect.succeed(error)),
        );
        if (refusal === null) {
          return;
        }
      }
      if (refusal !== null) {
        yield* leaveUnpaid(invoiceId)(refusal);
      }
    }).pipe(Effect.catch(leaveUnpaid(invoice.id ?? null)));

  const settle = Effect.gen(function* () {
    const cardIds = yield* listCards;
    const [firstCardId] = cardIds;
    if (firstCardId === undefined) {
      return true;
    }

    const { due, neverGranted } =
      input.endedSubscription === null
        ? { due: [], neverGranted: [] }
        : yield* listSubscriptionInvoices(input.endedSubscription.id).pipe(
            Effect.map(sortUnpaidInvoices(input.endedSubscription.endedAt)),
          );
    // Newest first: the unpaid upgrade itself goes last, because it marks the others when an
    // interrupted settlement starts again.
    yield* Effect.forEach(neverGranted.toReversed(), releaseNeverGranted, {
      concurrency: 1,
      discard: true,
    });

    const allInvoiced = yield* invoicePendingItems(firstCardId);

    const [drafts, open] = yield* Effect.all(
      [
        GetInvoices({ customer: input.customerId, limit: 100, status: "draft" }),
        GetInvoices({ customer: input.customerId, limit: 100, status: "open" }),
      ],
      { concurrency: 2 },
    );
    const settlements = [...(drafts.data ?? []), ...(open.data ?? [])].filter(
      (invoice) => invoice.metadata?.[SETTLEMENT_METADATA_KEY] !== undefined,
    );
    yield* Effect.forEach([...settlements, ...due], (invoice) => collect(invoice, cardIds), {
      concurrency: 1,
      discard: true,
    });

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
 * invoices, the pending items added since it started and its changes to the balance. Run it before the subscription ends, because the end of
 * a subscription, a card removal and an erasure all charge what is left through
 * `settleStripeBalance`. What the customer owes from before the subscription stays due.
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
