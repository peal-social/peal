import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Result from "effect/Result";
import { entitles } from "../Customer/Subscription.ts";
import type { Contract, Credit, Ending, PaidInvoice, Refusal } from "./Request.ts";

// The rules of the contract functions, as the former server applied them,
// pure: what cancelling or withdrawing does to a subscription, decided once
// from what the payment provider said of it and the moment the request
// came, which is the moment that counts however late it is applied.

const millis = DateTime.toEpochMillis;
const after = (one: DateTime.Utc, other: DateTime.Utc) => millis(one) > millis(other);

/**
 * How long a consumer may withdraw, from the day the contract started
 * (Directive 2011/83/EU art. 9; Code de la consommation L221-18).
 */
export const withdrawalPeriod = Duration.days(14);

/**
 * How far ahead a cancellation may ask its contract to end: a little over a
 * year, so a yearly plan can run to its end and no further. A later day is
 * a mistake, as a year mistyped, and would keep the plan renewing.
 */
export const desiredDayHorizonDays = 400;

/** How long the link emailed to a form's sender applies their request. */
export const confirmationLifetime = Duration.days(30);
const desiredDayHorizon = Duration.days(desiredDayHorizonDays);

/** Whether a day asked for is one a cancellation may ask, from `now`. */
export const withinHorizon = (desiredAt: DateTime.Utc | null, now: DateTime.Utc): boolean =>
  desiredAt === null || !after(desiredAt, DateTime.addDuration(now, desiredDayHorizon));

/** What a request does, decided: how the subscription ends and when, what goes back, and whether its usage so far is invoiced. */
export interface Decided {
  /** Null for a withdrawal, which ends the subscription at once. */
  readonly ending: Ending | null;
  readonly endsAt: DateTime.Utc;
  readonly credits: ReadonlyArray<Credit>;
  /** Per-social-account pricing bills the month past: ended at once, its usage to then is invoiced. */
  readonly invoiceNow: boolean;
}

/**
 * `amount × part ÷ whole`, rounded down, in integers: a share worked out in
 * floating point can land a hair below its cent (100 × 0.29 is
 * 28.999…) and lose it. Every argument is a whole number, `part` no more
 * than `whole`.
 */
const shareOf = (amount: number, part: number, whole: number): number =>
  Number((BigInt(amount) * BigInt(part)) / BigInt(whole));

/**
 * What goes back of a paid invoice when a cancellation received at `since`
 * is applied after the plan renewed: the lines for periods that began after
 * it, which the cancellation should have stopped, with their share of the
 * tax; never what the invoice also settled of earlier periods, and never
 * more than was paid. Rounded down. An invoice whose lines say nothing gives
 * nothing back: staff look at it.
 */
export const renewalRefund = (invoice: PaidInvoice, since: DateTime.Utc): number => {
  const total = invoice.lines.reduce((sum, { amount }) => sum + amount, 0);
  const renewed = invoice.lines
    .filter(({ start }) => after(start, since))
    .reduce((sum, { amount }) => sum + amount, 0);
  if (invoice.paid <= 0 || total <= 0 || renewed <= 0) return 0;
  return renewed >= total ? invoice.paid : shareOf(invoice.paid, renewed, total);
};

/**
 * What a consumer who withdraws at `at` gets back of what they paid for a
 * period: the part of it not supplied yet, to the millisecond (Directive
 * 2011/83/EU art. 14(3); Code de la consommation L221-25), rounded down.
 * A period over gives nothing; one not started gives all.
 */
export const unusedRefund = (
  paid: number,
  start: DateTime.Utc,
  end: DateTime.Utc,
  at: DateTime.Utc,
): number => {
  const length = millis(end) - millis(start);
  if (paid <= 0 || length <= 0) return 0;
  const left = Math.min(Math.max(millis(end) - millis(at), 0), length);
  return shareOf(paid, left, length);
};

const positive = (
  credits: ReadonlyArray<{ readonly invoiceId: string; readonly amount: number }>,
): ReadonlyArray<Credit> => credits.filter(({ amount }) => amount > 0);

/**
 * What cancelling the contract does, for a request received at
 * `receivedAt` and decided at `now` (Code de la consommation L215-1-1): the
 * contract ends with the period paid for, which is not refunded, or on the
 * later day asked for (D215-2, 4°); a trial ends at once. A request that
 * waited never costs its sender a renewal charged meanwhile: the plan then
 * ends at once and the renewals go back. Nothing to cancel when the
 * subscription gives no plan, started after the request came (another
 * contract), or is already set to end no later than this request asks.
 */
export const decideCancellation = (
  { facts }: Contract,
  {
    desiredAt,
    receivedAt,
  }: { readonly desiredAt: DateTime.Utc | null; readonly receivedAt: DateTime.Utc },
  now: DateTime.Utc,
): Result.Result<Decided, Refusal> => {
  const renewedSince =
    facts.currentPeriodStart !== null &&
    after(facts.currentPeriodStart, receivedAt) &&
    !(desiredAt !== null && after(desiredAt, facts.currentPeriodStart));
  const startedAfter = facts.startedAt !== null && after(facts.startedAt, receivedAt);
  const lateRefund = (): Decided => ({
    ending: "now",
    endsAt: now,
    credits: positive(
      facts.invoices.map((invoice) => ({
        invoiceId: invoice.invoiceId,
        amount: renewalRefund(invoice, receivedAt),
      })),
    ),
    invoiceNow: false,
  });

  // Ended since the request came: the renewal it should have stopped still goes back.
  if (facts.status === "canceled" && renewedSince && !startedAfter)
    return Result.succeed(lateRefund());
  if (!entitles(facts.status) || startedAfter) return Result.fail("nothingToCancel");

  const periodEnd = facts.currentPeriodEnd ?? now;
  const later = desiredAt !== null && after(desiredAt, periodEnd) ? desiredAt : null;
  const scheduled = facts.cancelAtPeriodEnd || facts.cancelAt !== null;
  // Already set to end: nothing to cancel, unless on a later day than this
  // request asks, as after a mistyped date: the end is then brought forward.
  if (scheduled && !after(facts.cancelAt ?? periodEnd, later ?? periodEnd))
    return Result.fail("nothingToCancel");
  if (facts.status === "trialing")
    return Result.succeed({ ending: "now", endsAt: now, credits: [], invoiceNow: false });
  if (later !== null)
    return Result.succeed({ ending: "onDate", endsAt: later, credits: [], invoiceNow: false });
  if (renewedSince) return Result.succeed(lateRefund());
  return Result.succeed({
    ending: "atPeriodEnd",
    endsAt: periodEnd,
    credits: [],
    invoiceNow: false,
  });
};

// The period a paid invoice bought: the span of the lines that charged, or
// else the subscription's current period; none when neither says.
const periodOf = (invoice: PaidInvoice, contract: Contract) => {
  const [first, ...rest] = invoice.lines.filter(({ amount }) => amount > 0);
  if (first !== undefined) {
    return rest.reduce(
      (span, line) => ({
        start: after(span.start, line.start) ? line.start : span.start,
        end: after(line.end, span.end) ? line.end : span.end,
      }),
      { start: first.start, end: first.end },
    );
  }
  const { currentPeriodStart: start, currentPeriodEnd: end } = contract.facts;
  return start === null || end === null ? undefined : { start, end };
};

/**
 * What withdrawing from the contract does, for a statement received at
 * `receivedAt` (Directive 2011/83/EU art. 9, 11a and 14(3); Code de la
 * consommation L221-18 to L221-28): the subscription ends at once and each
 * invoice it paid gets back the part of its period not supplied when the
 * statement came. Per-social-account pricing bills the month past: nothing
 * was paid ahead, so nothing goes back, and its usage to then is invoiced.
 * Refused when the subscription gives no plan (unless it ended after the
 * statement came, which loses nothing by waiting), when the statement came
 * before it started or 14 days or more after, and to a customer who buys
 * as a business.
 */
export const decideWithdrawal = (
  contract: Contract,
  receivedAt: DateTime.Utc,
): Result.Result<Decided, Refusal> => {
  const { facts } = contract;
  const endedSince =
    facts.status === "canceled" && facts.endedAt !== null && after(facts.endedAt, receivedAt);
  if (!entitles(facts.status) && !endedSince) return Result.fail("notSubscribed");
  if (facts.startedAt === null || after(facts.startedAt, receivedAt))
    return Result.fail("notSubscribed");
  if (!after(DateTime.addDuration(facts.startedAt, withdrawalPeriod), receivedAt))
    return Result.fail("expired");
  if (facts.business) return Result.fail("business");
  if (contract.plan === "payAsYouGo")
    return Result.succeed({ ending: null, endsAt: receivedAt, credits: [], invoiceNow: true });
  const credits = facts.invoices.map((invoice) => {
    const period = periodOf(invoice, contract);
    return {
      invoiceId: invoice.invoiceId,
      amount:
        period === undefined
          ? invoice.paid
          : unusedRefund(invoice.paid, period.start, period.end, receivedAt),
    };
  });
  return Result.succeed({
    ending: null,
    endsAt: receivedAt,
    credits: positive(credits),
    invoiceNow: false,
  });
};
