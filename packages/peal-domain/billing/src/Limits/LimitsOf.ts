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

/** What a plan allows, for a customer with `socialAccounts` connected. */
export const limitsOf = (
  card: RateCard,
  plan: Plan,
  freeTier: boolean,
  socialAccounts: number,
): PlanLimits =>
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
