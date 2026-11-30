import type { Plan } from "../Plan.ts";
import type { PlanLimits, RateCard } from "../RateCard.ts";

/** No limit at all, as on a server that does not bill. */
export const unlimited: PlanLimits = { accounts: null, members: null, scheduledPosts: null, assistantRequests: null, mediaStorage: null };

/** What a plan allows, for a customer with `accounts` connected. */
export const limitsOf = (card: RateCard, plan: Plan, freeTier: boolean, accounts: number): PlanLimits =>
  plan === "free"
    ? {
        accounts: freeTier ? card.freeAccounts : 0,
        members: null,
        scheduledPosts: null,
        assistantRequests: 0,
        mediaStorage: card.storage.withoutPaymentMethod,
      }
    : plan === "payAsYouGo"
      ? {
          accounts: null,
          members: null,
          scheduledPosts: null,
          assistantRequests: card.payingAssistantRequests,
          mediaStorage: Math.max(card.storage.minimum, card.storage.perAccount * accounts),
        }
      : card.legacyPlans[plan];
