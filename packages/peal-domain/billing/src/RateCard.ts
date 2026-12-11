import * as Schema from "effect/Schema";
import {
  type BilledMeter,
  Cents,
  type Meter,
  type SpendGroup,
  Units,
  isBilled,
  metersOf,
} from "./Meter.ts";

// The model takes its prices and limits as data. Peal Cloud's figures are
// the rate card in `peal-contract/rate-card` and `billing-plans`; the server
// maps them onto this schema and provides them through `Pricing`.

/** A meter's terms for one period: what is included, its price past that, its default spend cap. */
export const MeterTerms = Schema.Struct({
  /** Units included each period with a payment method. */
  included: Units,
  /** Units included each period without one: past them, the meter pauses. */
  includedWithout: Units,
  /** `cents` for every `per` units past what is included. */
  price: Schema.Struct({
    cents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    per: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  }),
  /** The spend cap of its group unless the customer sets one, in cents; null where there is none. */
  spendCap: Schema.NullOr(Cents),
  /** Whether the owner confirmed its price. One not confirmed bills nothing past what is included. */
  confirmed: Schema.Boolean,
  /** When set, `included` scales per connected account (month's peak, min 1) up to this many accounts. */
  perAccountCap: Schema.optionalKey(Units),
});
export type MeterTerms = typeof MeterTerms.Type;

/** What a plan limits: null for no limit. */
export const PlanLimits = Schema.Struct({
  /** Social accounts connected across the customer. */
  socialAccounts: Schema.NullOr(Units),
  /** Members of a workspace. */
  members: Schema.NullOr(Units),
  /** Posts scheduled to go out in a calendar month. */
  scheduledPosts: Schema.NullOr(Units),
  /** The writing assistant's requests in a day. */
  assistantRequests: Schema.NullOr(Units),
  /** Bytes of media stored. */
  mediaStorage: Schema.NullOr(Units),
});
export type PlanLimits = typeof PlanLimits.Type;

/** Every figure the model decides with. */
export const RateCard = Schema.Struct({
  meters: Schema.Struct({
    assistantRequests: MeterTerms,
    assistantImages: MeterTerms,
    outboundMessages: MeterTerms,
    managedAds: MeterTerms,
    automationRuns: MeterTerms,
    xApi: MeterTerms,
  }),
  /** The social accounts a customer connects for nothing, without a payment method. */
  freeSocialAccounts: Units,
  /** The most social accounts per-social-account pricing connects until a first invoice is paid. */
  socialAccountsUntilPaid: Units,
  /**
   * What per-social-account pricing may bill past what is included, across every
   * meter and the periods before, until a first invoice is paid, in cents:
   * the threshold its subscription invoices at meanwhile.
   */
  threshold: Cents,
  /** Media stored across the customer, in decimal bytes. */
  storage: Schema.Struct({ withoutPaymentMethod: Units, minimum: Units, perSocialAccount: Units }),
  /** The writing assistant's daily requests with a payment method, until its meter replaces them. */
  payingAssistantRequests: Units,
  /** What each legacy plan allows. */
  legacyPlans: Schema.Struct({
    starter: PlanLimits,
    pro: PlanLimits,
    business: PlanLimits,
    agency: PlanLimits,
  }),
});
export type RateCard = typeof RateCard.Type;

/**
 * Whether this server bills, and at which rates: `Unmetered` on a server
 * that does not bill (a self-hoster's), where nothing is counted or
 * limited; `Metered` with the rate card otherwise.
 */
export const Terms = Schema.Union([
  Schema.TaggedStruct("Unmetered", {}),
  Schema.TaggedStruct("Metered", { card: RateCard }),
]);
export type Terms = typeof Terms.Type;

/** `numerator / denominator` rounded half up, for whole numbers. */
const roundedHalfUp = (numerator: number, denominator: number): number =>
  Math.floor((2 * numerator + denominator) / (2 * denominator));

/** What `billed` units past what is included cost, in cents, a half cent rounded up. */
export const chargeOf = (terms: MeterTerms, billed: number): number =>
  roundedHalfUp(billed * terms.price.cents, terms.price.per);

/** The most units whose price, unrounded, stays within `cents`. */
export const unitsWithin = (terms: MeterTerms, cents: number): number =>
  cents <= 0 || terms.price.cents === 0
    ? 0
    : Math.floor((cents * terms.price.per) / terms.price.cents);

/** A group's spend cap unless the customer set one: its first meter's, else nothing. */
export const defaultSpendCap = (card: RateCard, group: SpendGroup): number => {
  const first = metersOf[group][0];
  return first === undefined ? 0 : (card.meters[first].spendCap ?? 0);
};

/** Whether every meter of a group has its price confirmed, so a spend cap may be set. */
export const capOffered = (card: RateCard, group: SpendGroup): boolean =>
  metersOf[group].every((meter: BilledMeter) => card.meters[meter].confirmed);

/** A meter counted and never priced: nothing included, nothing billed. */
const countedOnly: MeterTerms = {
  included: 0,
  includedWithout: 0,
  price: { cents: 0, per: 1 },
  spendCap: null,
  confirmed: false,
};

/** Effective units included with a payment method for `peakAccounts` peak connected accounts in the period. */
export const effectiveIncluded = (terms: MeterTerms, peakAccounts: number): number =>
  terms.perAccountCap === undefined
    ? terms.included
    : terms.included * Math.min(terms.perAccountCap, Math.max(1, peakAccounts));

/** A meter's terms on the card; `posts`, which is never priced, has the terms of a meter counted only. */
export const termsOf = (card: RateCard, meter: Meter): MeterTerms =>
  isBilled(meter) ? card.meters[meter] : countedOnly;
