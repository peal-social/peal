import * as Schema from "effect/Schema";
import { SubscriptionStatus } from "../Customer/Subscription.ts";
import { PaidPlan } from "../Plan.ts";

/**
 * What a customer asks of their contract: to cancel it (Code de la
 * consommation L215-1-1), or, as a consumer within 14 days of it, to
 * withdraw from it (L221-18; Directive 2011/83/EU art. 9 and 11a).
 * Persisted names.
 */
export const RequestKind = Schema.Literals(["cancellation", "withdrawal"]);
export type RequestKind = typeof RequestKind.Type;

/**
 * How a request came: from a member who manages billing, in their own
 * session, or from the form anyone reaches without signing in.
 */
export const RequestChannel = Schema.Literals(["session", "form"]);
export type RequestChannel = typeof RequestChannel.Type;

/** The languages a form's sender is answered in. */
export const RequestLocale = Schema.Literals(["en", "fr"]);
export type RequestLocale = typeof RequestLocale.Type;

/**
 * Why a request that found its contract was not applied: the subscription
 * was already set to end or over (`nothingToCancel`), or could not be
 * withdrawn from (`notSubscribed`; `expired`, its 14 days were over when the
 * request came; `business`, its customer buys with a verified VAT number).
 * Persisted names.
 */
export const Refusal = Schema.Literals(["nothingToCancel", "notSubscribed", "expired", "business"]);
export type Refusal = typeof Refusal.Type;

/**
 * Why a request waits for staff: no contract was found for its address
 * (`unmatched`), its sender did not follow their link in time
 * (`unconfirmed`), the payment provider refused what it was asked
 * (`providerRefused`), or its address was sent as many acknowledgements as
 * a day allows, so its link could not go (`withheld`).
 */
export const StaffReasonForRequest = Schema.Literals([
  "unmatched",
  "unconfirmed",
  "providerRefused",
  "withheld",
]);
export type StaffReasonForRequest = typeof StaffReasonForRequest.Type;

/**
 * What cancelling does to the subscription, as decided once:
 *
 * - `atPeriodEnd`: it ends with the period paid for, at `endsAt`, and
 *   nothing more is charged;
 * - `onDate`: it ends on the later day its sender asked for: it renews
 *   until then, its last period charged only up to that day;
 * - `now`: it ends at once: a trial, which charged nothing, or a plan that
 *   renewed after the request came and before it could be applied, whose
 *   renewals since go back (the credits).
 */
export const Ending = Schema.Literals(["atPeriodEnd", "onDate", "now"]);
export type Ending = typeof Ending.Type;

/** What goes back of one paid invoice, in the currency's minor units. */
export const Credit = Schema.Struct({
  invoiceId: Schema.NonEmptyString,
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type Credit = typeof Credit.Type;

/** An amount of money, in the currency's minor units. */
export const Money = Schema.Struct({ amount: Schema.Int, currency: Schema.NonEmptyString });
export type Money = typeof Money.Type;

/** A line of a paid invoice: what it charged, before tax, and the period it was for. */
export const InvoiceLine = Schema.Struct({
  /** Negative for a credit, as for the unused part of a plan. */
  amount: Schema.Int,
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
});
export type InvoiceLine = typeof InvoiceLine.Type;

/** An invoice of the subscription that was paid, as the provider gives it. */
export const PaidInvoice = Schema.Struct({
  invoiceId: Schema.NonEmptyString,
  /** What it took, tax included, in the currency's minor units. */
  paid: Schema.Int,
  currency: Schema.NonEmptyString,
  lines: Schema.Array(InvoiceLine),
});
export type PaidInvoice = typeof PaidInvoice.Type;

/**
 * A subscription as the payment provider describes it when a request is
 * decided: where it stands, its contract's start, its current period, an
 * end already set (at the period's end, or on a day), when it ended,
 * whether its customer buys as a business (a VAT number the provider
 * verified), and the invoices it paid, newest first.
 */
export const ContractFacts = Schema.Struct({
  status: SubscriptionStatus,
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  currentPeriodStart: Schema.NullOr(Schema.DateTimeUtc),
  currentPeriodEnd: Schema.NullOr(Schema.DateTimeUtc),
  cancelAtPeriodEnd: Schema.Boolean,
  cancelAt: Schema.NullOr(Schema.DateTimeUtc),
  endedAt: Schema.NullOr(Schema.DateTimeUtc),
  business: Schema.Boolean,
  currency: Schema.NonEmptyString,
  invoices: Schema.Array(PaidInvoice),
});
export type ContractFacts = typeof ContractFacts.Type;

/** The subscription a request is decided on: its id, the plan billing keeps for it, and the provider's facts. */
export const Contract = Schema.Struct({
  subscriptionId: Schema.NonEmptyString,
  plan: PaidPlan,
  facts: ContractFacts,
});
export type Contract = typeof Contract.Type;
