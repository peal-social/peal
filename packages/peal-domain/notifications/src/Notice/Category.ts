import * as Schema from "effect/Schema";
import type { Kind, KindTag } from "./Kind.ts";

/**
 * The groups of notices a person turns their email on or off for. Every
 * notice they are told reaches the app whatever they choose. Persisted
 * names: add, never rename.
 */
export const Category = Schema.Literals([
  // A rule that acts by itself ended, or its follow-ups did not go out.
  "automations",
  // A social account to reconnect, now or soon, or whose messages were turned off.
  "socialAccountReconnect",
  // Comments and messages received.
  "comments",
  "feedStopped",
  "postFailed",
  "postPublished",
  // Approvals asked for and decided, and comments in a post's review.
  "postReview",
  "postUnconfirmed",
  "recyclingEnded",
  // Deliveries to a webhook endpoint failing for good.
  "webhookFailing",
]);
export type Category = typeof Category.Type;

const categories: Record<KindTag, Category | "always" | "never"> = {
  PostPublished: "postPublished",
  PostFailed: "postFailed",
  PostUnconfirmed: "postUnconfirmed",
  PostApprovalRequested: "postReview",
  PostApproved: "postReview",
  PostRejected: "postReview",
  PostCommented: "postReview",
  CommentsReceived: "comments",
  MessagesReceived: "comments",
  MessagesTurnedOff: "socialAccountReconnect",
  SocialAccountReconnectRequired: "socialAccountReconnect",
  SocialAccountReconnectSoon: "socialAccountReconnect",
  // Billing's reminders and confirmations go by email always: consumer law
  // asks for them on a durable medium. Money spent on ads too: an owner
  // answers for it.
  SubscriptionStarted: "always",
  TrialEnding: "always",
  PaymentMethodNeeded: "always",
  PlansRetiring: "always",
  AllowanceReached: "always",
  SpendCapUsed: "always",
  SubscriptionRenewing: "always",
  SubscriptionCancelled: "always",
  SubscriptionWithdrawn: "always",
  AdBoostChanged: "always",
  AdConnectionReconnectRequired: "always",
  // An endpoint turned off: the systems behind it hear nothing more until someone acts.
  WebhookEndpointDisabled: "always",
  WebhookDeliveriesFailing: "webhookFailing",
  RecyclingEnded: "recyclingEnded",
  FeedStopped: "feedStopped",
  FollowUpsNotSent: "automations",
  FollowUpRuleStopped: "automations",
  CommentRuleStopped: "automations",
  // Followed on the media page: told in the app only.
  VideoGenerationEnded: "never",
  SlideshowEnded: "never",
};

/**
 * Which email choice covers a kind: a category, `always` for those no
 * choice covers, `never` for those told in the app alone.
 */
export const categoryOf = (kind: Kind): Category | "always" | "never" => categories[kind._tag];
