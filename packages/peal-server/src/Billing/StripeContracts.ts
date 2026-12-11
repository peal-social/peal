import { Retry } from "@distilled.cloud/stripe";
import {
  CreateCreditNote,
  GetCreditNotes,
  GetCustomerTaxIds,
  GetInvoicePayments,
  GetInvoices,
  GetInvoice,
  GetRefunds,
  GetSubscription,
  UpdateSubscription,
} from "@distilled.cloud/stripe/stripe";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ContractRefused,
  Contracts,
  CreditRefused,
} from "peal-domain-billing/Contract/Contracts.external";
import type { ContractFacts, PaidInvoice } from "peal-domain-billing/Contract/Request";
import { SubscriptionStatus } from "peal-domain-billing/Customer/Subscription";
import { idOf } from "./ProviderEvent.ts";
import { outcomeOf } from "./ProviderOutcome.ts";
import { ProviderUnavailable } from "./ProviderUnavailable.ts";
import { type StripeSettings, stripeClient } from "./StripeSettings.ts";
import { endSubscriptionAtProvider } from "./SubscriptionEnd.ts";

// What the contract functions read of the provider's objects, and nothing
// more: a field the provider adds or drops elsewhere changes nothing here.

const Ref = Schema.Union([Schema.NonEmptyString, Schema.Struct({ id: Schema.NonEmptyString })]);
const Seconds = Schema.NullOr(Schema.Int);
const Metadata = Schema.Record(Schema.String, Schema.String).pipe(
  Schema.NullOr,
  Schema.optionalKey,
);

const SubscriptionRead = Schema.Struct({
  customer: Ref,
  status: Schema.String,
  currency: Schema.NonEmptyString,
  start_date: Schema.optionalKey(Seconds),
  cancel_at: Schema.optionalKey(Seconds),
  cancel_at_period_end: Schema.optionalKey(Schema.Boolean),
  ended_at: Schema.optionalKey(Seconds),
  items: Schema.Struct({
    data: Schema.Array(
      Schema.Struct({
        current_period_start: Schema.optionalKey(Seconds),
        current_period_end: Schema.optionalKey(Seconds),
      }),
    ),
  }),
});

const InvoiceRead = Schema.Struct({
  id: Schema.NonEmptyString,
  amount_paid: Schema.Int,
  /** What credit notes made after it was paid took back of it. */
  post_payment_credit_notes_amount: Schema.Int.pipe(Schema.NullOr, Schema.optionalKey),
  currency: Schema.NonEmptyString,
  lines: Schema.optionalKey(
    Schema.Struct({
      data: Schema.Array(
        Schema.Struct({
          amount: Schema.Int,
          period: Schema.Struct({ start: Schema.Int, end: Schema.Int }).pipe(
            Schema.NullOr,
            Schema.optionalKey,
          ),
        }),
      ),
    }),
  ),
});

const TaxIdRead = Schema.Struct({
  type: Schema.String,
  verification: Schema.Struct({ status: Schema.String }).pipe(Schema.NullOr, Schema.optionalKey),
});

const CreditNoteRead = Schema.Struct({
  amount: Schema.optionalKey(Schema.Int),
  metadata: Metadata,
  /** The refunds the note made, which are not refunds outside a note. */
  refunds: Schema.Struct({ refund: Ref }).pipe(Schema.Array, Schema.NullOr, Schema.optionalKey),
});

const PaymentRead = Schema.Struct({
  payment: Schema.Struct({ payment_intent: Ref.pipe(Schema.NullOr, Schema.optionalKey) }),
});

const RefundRead = Schema.Struct({
  id: Schema.NonEmptyString,
  amount: Schema.Int,
  status: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});

const decodeSubscription = Schema.decodeUnknownOption(SubscriptionRead);
const decodeInvoice = Schema.decodeUnknownOption(InvoiceRead);
const decodeTaxId = Schema.decodeUnknownOption(TaxIdRead);
const decodeCreditNote = Schema.decodeUnknownOption(CreditNoteRead);
const decodePayment = Schema.decodeUnknownOption(PaymentRead);
const decodeRefund = Schema.decodeUnknownOption(RefundRead);
const decodeStatus = Schema.decodeUnknownOption(SubscriptionStatus);
const decodeList = Schema.decodeUnknownOption(
  Schema.Struct({ data: Schema.Array(Schema.Unknown) }),
);

const instant = (seconds: number | null | undefined) =>
  seconds === null || seconds === undefined ? null : DateTime.makeUnsafe(seconds * 1000);
const seconds = (at: DateTime.Utc) => Math.floor(DateTime.toEpochMillis(at) / 1000);

/** The items of a list the provider answered, each read as `decode` reads it; those it cannot read are left out. */
const itemsOf = <A>(
  answer: unknown,
  decode: (item: unknown) => Option.Option<A>,
): ReadonlyArray<A> =>
  Option.match(decodeList(answer), {
    onNone: () => [],
    onSome: ({ data }) => data.flatMap((item) => Option.toArray(decode(item))),
  });

/** A refund that took money back, or still may. */
const refunding: ReadonlySet<string> = new Set(["pending", "requires_action", "succeeded"]);

/** The codes of a change the provider refuses for good: the subscription or invoice gone, or in a state it cannot change. */
const changeRefusals: ReadonlySet<string> = new Set(["resource_missing", "subscription_canceled"]);

/** The codes of a credit the provider refuses for good: more than the invoice has left to give, or an invoice it cannot credit. */
const creditRefusals: ReadonlySet<string> = new Set([
  "resource_missing",
  "credit_note_amount_exceeds_invoice_amount",
  "invoice_not_paid",
  "charge_disputed",
  "charge_already_refunded",
  "amount_too_large",
  "parameter_invalid_integer",
]);

/** A call that may go again: a defect of the run, which the policy runs again under the same keys. */
const unavailable = (operation: string) => (error: unknown) =>
  Effect.die(new ProviderUnavailable({ operation, outcome: outcomeOf(error, new Set()) }));

/** An answer the server cannot read: a defect too, so nothing is decided on half a subscription. */
const unreadable = (operation: string) =>
  Effect.die(
    new ProviderUnavailable({
      operation,
      outcome: { sort: "unknown", tag: "Unreadable", code: undefined },
    }),
  );

/**
 * The contract functions' calls to Stripe, through `@distilled.cloud/stripe`,
 * one attempt each (`Retry.none`): the policy that made a call runs again
 * under the same keys.
 *
 * - `describe` reads the subscription (its status, start, current period
 *   from its items, an end already set, when it ended), the customer's tax
 *   ids (a verified EU VAT number makes it a business) and its paid
 *   invoices with their lines, each with what is still refundable of it as
 *   `paid` (`refundableOf`): a second request on a contract whose invoice
 *   went back already finds nothing left to give.
 * - `cancelAt` sets `cancel_at_period_end`, or `cancel_at` on a day, with
 *   prorations up to that day, under the key given.
 * - `credit` makes a credit note refunded to the payment method, its key in
 *   its metadata, for no more than is still refundable of the invoice; it
 *   first lists the invoice's credit notes, so a key that made one already
 *   makes nothing more, whatever the provider's own idempotency window, and
 *   answers what that note credited.
 * - `end` deletes the subscription at once, without proration, its usage
 *   invoiced when asked; one the provider no longer has, or that reads
 *   ended already, is done (`SubscriptionEnd.ts`).
 */
export const stripeContracts = (settings: StripeSettings) => {
  const client = stripeClient(settings);
  const run = <A, E, R>(operation: string, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Retry.none,
      Effect.timeout("20 seconds"),
      Effect.catchTag("TimeoutError", () =>
        Effect.die(
          new ProviderUnavailable({
            operation,
            outcome: { sort: "unavailable", tag: "TimeoutError" },
          }),
        ),
      ),
      Effect.provide(client),
      Effect.withSpan(`Peal.Billing.contracts.${operation}`),
    );

  // What is still refundable of an invoice, as the former server read it:
  // what it took, less the credit notes made after it was paid, less the
  // refunds of its payments made outside a credit note (from the
  // provider's dashboard), never below nothing.
  const refundableOf = (
    operation: string,
    invoice: {
      readonly id: string;
      readonly amount_paid: number;
      readonly post_payment_credit_notes_amount?: number | null | undefined;
    },
    notes: ReadonlyArray<typeof CreditNoteRead.Type>,
  ) =>
    Effect.gen(function* () {
      const payments = yield* GetInvoicePayments({ invoice: invoice.id, limit: 100 }).pipe(
        Effect.catch(unavailable(operation)),
      );
      const intents = itemsOf(payments, decodePayment).flatMap(({ payment }) =>
        payment.payment_intent === undefined || payment.payment_intent === null
          ? []
          : [idOf(payment.payment_intent)],
      );
      const refunds = yield* Effect.forEach(
        intents,
        (intent) =>
          GetRefunds({ payment_intent: intent, limit: 100 }).pipe(
            Effect.catch(unavailable(operation)),
            Effect.map((answer) => itemsOf(answer, decodeRefund)),
          ),
        { concurrency: 1 },
      );
      const fromNotes = new Set(
        notes.flatMap(({ refunds: made }) => (made ?? []).map(({ refund }) => idOf(refund))),
      );
      const outside = refunds
        .flat()
        .filter(
          ({ id, status }) =>
            !fromNotes.has(id) && status !== undefined && status !== null && refunding.has(status),
        )
        .reduce((sum, { amount }) => sum + amount, 0);
      return Math.max(
        0,
        invoice.amount_paid - (invoice.post_payment_credit_notes_amount ?? 0) - outside,
      );
    });

  const notesOf = (operation: string, invoiceId: string) =>
    GetCreditNotes({ invoice: invoiceId, limit: 100 }).pipe(
      Effect.catch(unavailable(operation)),
      Effect.map((answer) => itemsOf(answer, decodeCreditNote)),
    );

  const describe = ({ subscriptionId }: { readonly subscriptionId: string }) =>
    Effect.gen(function* () {
      const answered = yield* GetSubscription({ subscription_exposed_id: subscriptionId }).pipe(
        Effect.catch(unavailable("describe")),
      );
      const subscription = decodeSubscription(answered);
      if (Option.isNone(subscription)) return yield* unreadable("describe");
      const status = decodeStatus(subscription.value.status);
      if (Option.isNone(status)) return yield* unreadable("describe");
      const taxIds = yield* GetCustomerTaxIds({
        customer: idOf(subscription.value.customer),
        limit: 100,
      }).pipe(Effect.catch(unavailable("describe")));
      const invoices = yield* GetInvoices({
        subscription: subscriptionId,
        status: "paid",
        limit: 100,
      }).pipe(Effect.catch(unavailable("describe")));
      const [item] = subscription.value.items.data;
      const read = yield* Effect.forEach(
        itemsOf(invoices, decodeInvoice).filter(({ amount_paid }) => amount_paid > 0),
        (invoice) =>
          Effect.gen(function* () {
            const left = yield* refundableOf(
              "describe",
              invoice,
              yield* notesOf("describe", invoice.id),
            );
            return { ...invoice, left };
          }),
        { concurrency: 1 },
      );
      const paid: ReadonlyArray<PaidInvoice> = read
        .filter(({ left }) => left > 0)
        .map((invoice) => ({
          invoiceId: invoice.id,
          paid: invoice.left,
          currency: invoice.currency,
          lines: (invoice.lines?.data ?? []).flatMap(({ amount, period }) =>
            period === undefined || period === null
              ? []
              : [
                  {
                    amount,
                    start: DateTime.makeUnsafe(period.start * 1000),
                    end: DateTime.makeUnsafe(period.end * 1000),
                  },
                ],
          ),
        }));
      const facts: ContractFacts = {
        status: status.value,
        startedAt: instant(subscription.value.start_date),
        currentPeriodStart: instant(item?.current_period_start),
        currentPeriodEnd: instant(item?.current_period_end),
        cancelAtPeriodEnd: subscription.value.cancel_at_period_end ?? false,
        cancelAt: instant(subscription.value.cancel_at),
        endedAt: instant(subscription.value.ended_at),
        business: itemsOf(taxIds, decodeTaxId).some(
          ({ type, verification }) => type === "eu_vat" && verification?.status === "verified",
        ),
        currency: subscription.value.currency,
        invoices: paid,
      };
      return facts;
    });

  const refusedOr =
    <E>(operation: string, refusals: ReadonlySet<string>, refused: (code: string) => E) =>
    (error: unknown) => {
      const outcome = outcomeOf(error, refusals);
      return outcome.sort === "refused"
        ? Effect.fail(refused(outcome.code))
        : Effect.die(new ProviderUnavailable({ operation, outcome }));
    };

  return Contracts.toLayer(
    Effect.succeed({
      describe: (args) => run("describe", describe(args)),
      cancelAt: ({ subscriptionId, at, idempotencyKey }) =>
        run(
          "cancelAt",
          UpdateSubscription({
            subscription_exposed_id: subscriptionId,
            ...(at === null
              ? { cancel_at_period_end: true }
              : { cancel_at: seconds(at), proration_behavior: "create_prorations" }),
            idempotencyKey,
          }).pipe(
            Effect.as({}),
            Effect.catch(
              refusedOr("cancelAt", changeRefusals, (code) => ContractRefused.make({ code })),
            ),
          ),
        ),
      credit: ({ invoiceId, amount, idempotencyKey }) =>
        run(
          "credit",
          Effect.gen(function* () {
            const notes = yield* notesOf("credit", invoiceId);
            const made = notes.find(({ metadata }) => metadata?.["peal_key"] === idempotencyKey);
            if (made !== undefined) return { credited: made.amount ?? 0 };
            const answered = yield* GetInvoice({ invoice: invoiceId }).pipe(
              Effect.catch(unavailable("credit")),
            );
            const invoice = decodeInvoice(answered);
            if (Option.isNone(invoice)) return yield* unreadable("credit");
            const credited = Math.min(amount, yield* refundableOf("credit", invoice.value, notes));
            if (credited <= 0) return { credited: 0 };
            return yield* CreateCreditNote({
              invoice: invoiceId,
              amount: credited,
              refund_amount: credited,
              metadata: { peal_key: idempotencyKey },
              idempotencyKey,
            }).pipe(
              Effect.as({ credited }),
              Effect.catch(
                refusedOr("credit", creditRefusals, (code) => CreditRefused.make({ code })),
              ),
            );
          }),
        ),
      end: ({ subscriptionId, invoiceNow, idempotencyKey }) =>
        run(
          "end",
          endSubscriptionAtProvider("end", {
            subscriptionId,
            invoiceNow,
            comment: `Ended by Peal (${idempotencyKey})`,
          }),
        ),
    }),
  );
};
