import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { planCatalogue, type PlanLimits as ContractLimits } from "peal-contract/billing-plans";
import { freeAccountsOf, rateCard, unconfirmedMeters, type Meter } from "peal-contract/rate-card";
import { CurrentTerms } from "peal-domain-billing/CurrentTerms.context";
import { Pricing } from "peal-domain-billing/Pricing.middleware";
import type { MeterTerms, PlanLimits, RateCard, Terms } from "peal-domain-billing/RateCard";

/**
 * What per-social-account pricing may bill past what is included until a first
 * invoice is paid, in cents: the old server's `unverifiedThreshold`
 * (`billing/domain/account-days.ts` on main). The contract's rate card does
 * not carry it yet.
 */
const threshold = 10_000;

const termsOf = (meter: Meter): MeterTerms => {
  const terms = rateCard.meters[meter];
  return {
    included: terms.allowance,
    includedWithout: terms.allowanceWithout,
    price: rateCard.prices.usd.meters[meter],
    spendCap: terms.ceiling,
    confirmed: !unconfirmedMeters.includes(meter),
    ...(terms.perAccountCap === undefined ? {} : { perAccountCap: terms.perAccountCap }),
  };
};

const limitsOf = (limits: ContractLimits): PlanLimits => ({
  socialAccounts: limits.channels,
  members: limits.members,
  scheduledPosts: limits.scheduledPosts,
  assistantRequests: limits.assistantRequests,
  mediaStorage: limits.mediaStorage,
});

/**
 * Peal Cloud's rate card (`peal-contract/rate-card` and `billing-plans`) as
 * the billing model takes it: the contract's words (allowance, ceiling,
 * channels, accounts) mapped onto the model's (included, spend cap, social accounts).
 */
export const pealCard: RateCard = {
  meters: {
    assistantRequests: termsOf("assistantRequests"),
    assistantImages: termsOf("assistantImages"),
    outboundMessages: termsOf("outboundMessages"),
    managedAds: termsOf("managedAds"),
    automationRuns: termsOf("automationRuns"),
    xApi: termsOf("xApi"),
  },
  freeSocialAccounts: freeAccountsOf(rateCard),
  socialAccountsUntilPaid: rateCard.unverifiedCeiling,
  threshold,
  storage: {
    withoutPaymentMethod: rateCard.storage.withoutPaymentMethod,
    minimum: rateCard.storage.minimum,
    perSocialAccount: rateCard.storage.perAccount,
  },
  // The old server's `payingAssistantRequests`: the pro plan's.
  payingAssistantRequests: planCatalogue.pro.limits.assistantRequests ?? 0,
  legacyPlans: {
    starter: limitsOf(planCatalogue.starter.limits),
    pro: limitsOf(planCatalogue.pro.limits),
    business: limitsOf(planCatalogue.business.limits),
    agency: limitsOf(planCatalogue.agency.limits),
  },
};

/**
 * Whether this server bills: only with a payment provider's key
 * (`STRIPE_SECRET_KEY`), as before. Without one, nothing is counted or
 * limited (`Unmetered`), which is what a self-hoster runs.
 */
export const termsFromConfig = Effect.map(
  Config.option(Config.Redacted("STRIPE_SECRET_KEY")),
  (key): Terms =>
    Option.isSome(key) ? { _tag: "Metered", card: pealCard } : { _tag: "Unmetered" },
);

/** The `Pricing` middleware with the terms given. */
export const pricingWith = (terms: Terms) =>
  Layer.succeed(Pricing, (effect) => Effect.provideService(effect, CurrentTerms, terms));

/** The `Pricing` middleware with the terms this server's settings say, read once when it starts. */
export const PricingLive = Layer.unwrap(Effect.map(termsFromConfig, pricingWith));
