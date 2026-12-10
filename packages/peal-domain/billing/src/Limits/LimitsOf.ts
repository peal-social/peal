import type { Plan } from "../Plan.ts";
import type { PlanLimits, RateCard } from "../RateCard.ts";

/** No limit at all, as on a server that does not bill. */
export const unlimited: PlanLimits = {
  socialAccounts: null,
  members: null,
  scheduledPosts: null,
  assistantRequests: null,
  mediaStorage: null,
};

/**
 * What a plan allows, for a customer with `socialAccounts` connected.
 * When `limitOverride` is on, Peal's own limits are lifted while
 * `assistantRequests` stays on the plan's terms (external AI partner cost).
 */
export const limitsOf = (
  card: RateCard,
  plan: Plan,
  freeTier: boolean,
  socialAccounts: number,
  limitOverride = false,
): PlanLimits => {
  const base: PlanLimits =
    plan === "free"
      ? {
          socialAccounts: freeTier ? card.freeSocialAccounts : 0,
          members: null,
          scheduledPosts: null,
          assistantRequests: 0,
          mediaStorage: card.storage.withoutPaymentMethod,
        }
      : plan === "payAsYouGo"
        ? {
            socialAccounts: null,
            members: null,
            scheduledPosts: null,
            assistantRequests: card.payingAssistantRequests,
            mediaStorage: Math.max(
              card.storage.minimum,
              card.storage.perSocialAccount * socialAccounts,
            ),
          }
        : card.legacyPlans[plan];
  return limitOverride
    ? {
        socialAccounts: null,
        members: null,
        scheduledPosts: null,
        assistantRequests: base.assistantRequests,
        mediaStorage: null,
      }
    : base;
};
