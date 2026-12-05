import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

// Every list below is the vocabulary of the model that records the fact,
// copied here because a model imports no other model. Persisted names: add
// a member or a field, never rename or remove one.

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

/** Why a post did not go out on a social account, as publishing records it (`FailureReason`). */
export const PostFailureReason = Schema.Literals([
  "contentRejected",
  "socialAccountDisconnected",
  "socialAccountDisabled",
  "mediaRemoved",
  "mediaRejected",
  "missed",
  "notPublished",
  "rateLimited",
  "quotaExceeded",
  "tokenExpired",
  "unavailable",
  "appNotAudited",
  "appBillingLimit",
  "planLimit",
  "partsNotSent",
  "repliesNotAllowed",
  "paymentMethodRequired",
  "xCeilingReached",
  "paymentFailed",
  "perSocialAccountPricingRequired",
  "xThreadCut",
  "forumThreadNameRequired",
  "chatMigrated",
  "cannotPost",
]);
export type PostFailureReason = typeof PostFailureReason.Type;

/** Who did something in a post's review. Never their name: the post's page shows it to those who may read it. */
export const ReviewParty = Schema.Literals(["member", "visitor", "application"]);

/** A plan someone pays for, as billing names it (`PaidPlan`). */
export const PaidPlan = Schema.Literals(["starter", "pro", "business", "agency", "payAsYouGo"]);

/** What a customer's month counts, as billing names it (`Meter`). */
export const Meter = Schema.Literals([
  "assistantRequests",
  "assistantImages",
  "outboundMessages",
  "managedAds",
  "automationRuns",
  "xApi",
  "posts",
]);

/** An amount in the currency's smallest unit. */
export const Money = Schema.Struct({
  amount: Schema.Int,
  currency: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(3)),
});

/** A workspace holds `used` of something its plan allows `allowed` of. */
export const Excess = Schema.Struct({
  limit: Schema.Literals(["socialAccounts", "members", "mediaStorage"]),
  allowed: Schema.Int,
  used: Schema.Int,
});

/** Per-account pricing's rates: the social accounts free, then each band's monthly price per social account. */
export const Rates = Schema.Struct({
  freeSocialAccounts: Schema.Int,
  bands: Schema.Array(Schema.Struct({ upTo: Schema.NullOr(Schema.Int), monthly: Schema.Int })),
  currency: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(3)),
});

const RecyclingEndReason = Schema.Literals([
  "sourceGone",
  "starterGone",
  "noSocialAccounts",
  "contentRejected",
  "planLimit",
  "queueGone",
  "queueFull",
  "sourceWithdrawn",
]);
const FeedStopReason = Schema.Literals([
  "unreachable",
  "notAFeed",
  "gone",
  "starterGone",
  "queueGone",
]);
const FollowUpNotSentReason = Schema.Literals([
  "failed",
  "unconfirmed",
  "windowEnded",
  "notGranted",
  "notApproved",
]);
const AutomationStopReason = Schema.Literals(["starterGone", "socialAccountGone"]);
const GenerationFailure = Schema.Literals([
  "unavailable",
  "keyUnreadable",
  "settingsRefused",
  "addressRefused",
  "redirected",
  "unreachable",
  "refused",
  "timedOut",
  "unusableAnswer",
  "sourceUnavailable",
  "storageFull",
  "notStored",
  "interrupted",
]);

// A post's social account is null once it was disconnected before the notice was asked for.
const onPost = { postId: PostId, socialAccountId: Schema.NullOr(SocialAccountId) };

/**
 * What a notice tells: one fact of another model, as ids, counts, amounts,
 * instants and reasons, never text a person wrote (a post's, a comment's, a
 * name, a handle) nor an address. Each reader gets it in their language,
 * in the app and by email, written when it reaches them from what the
 * models hold then.
 */
export const Kind = Schema.Union([
  // Publishing: the post went live on the social account.
  Schema.TaggedStruct("PostPublished", onPost),
  // Publishing: the post did not go out on the social account. With `notSent`, the
  // post itself is live, and only its first comment or its later parts did
  // not go out.
  Schema.TaggedStruct("PostFailed", {
    ...onPost,
    reason: PostFailureReason,
    notSent: Schema.optionalKey(Schema.Literals(["firstComment", "laterParts"])),
  }),
  // Publishing: whether it went live is not known; a member checks.
  Schema.TaggedStruct("PostUnconfirmed", onPost),
  // Publishing: the post waits for an approval to go out at `scheduledAt`.
  Schema.TaggedStruct("PostApprovalRequested", { postId: PostId, scheduledAt: Schema.DateTimeUtc }),
  // Publishing: the post was approved; `late` puts it back to draft for a new time.
  Schema.TaggedStruct("PostApproved", { postId: PostId, by: ReviewParty, late: Schema.Boolean }),
  // Publishing: changes were asked for; the post is back to draft.
  Schema.TaggedStruct("PostRejected", { postId: PostId, by: ReviewParty }),
  // Review: someone commented on the post.
  Schema.TaggedStruct("PostCommented", { postId: PostId, by: ReviewParty }),
  // Inbox: `count` comments read for the first time under a live post or external/ad thread.
  Schema.TaggedStruct("CommentsReceived", {
    postId: Schema.NullOr(PostId),
    threadId: Id,
    count: Schema.Int,
  }),
  // Inbox: `count` direct messages to the social account, read for the first time.
  Schema.TaggedStruct("MessagesReceived", {
    socialAccountId: SocialAccountId,
    conversationId: Id,
    count: Schema.Int,
  }),
  // Inbox: the social account's direct messages were turned off; what was kept of them is gone.
  Schema.TaggedStruct("MessagesTurnedOff", { socialAccountId: SocialAccountId }),
  // Social accounts: the social account's sign-in stopped working; nothing is posted until it is reconnected.
  Schema.TaggedStruct("SocialAccountReconnectRequired", { socialAccountId: SocialAccountId }),
  // Social accounts: the social account's sign-in cannot be renewed and ends at `expiresAt`.
  Schema.TaggedStruct("SocialAccountReconnectSoon", {
    socialAccountId: SocialAccountId,
    expiresAt: Schema.DateTimeUtc,
  }),
  // Billing: a subscription started.
  Schema.TaggedStruct("SubscriptionStarted", {
    plan: PaidPlan,
    interval: Schema.Literals(["month", "year"]),
    price: Money,
    rates: Schema.optionalKey(Rates),
    reference: Schema.optionalKey(Id),
    startedAt: Schema.DateTimeUtc,
    trialEnd: Schema.NullOr(Schema.DateTimeUtc),
  }),
  // Billing: the trial ends at `endsAt`; `over` is what is held beyond the free plan.
  Schema.TaggedStruct("TrialEnding", {
    plan: PaidPlan,
    endsAt: Schema.DateTimeUtc,
    over: Schema.Array(Excess),
  }),
  // Billing: more social accounts than the free tier allows; posting goes on until `graceUntil`.
  Schema.TaggedStruct("PaymentMethodNeeded", {
    socialAccounts: Schema.Int,
    allowed: Schema.Int,
    graceUntil: Schema.DateTimeUtc,
  }),
  // Billing: a legacy plan is retired; its subscription ends at `endsAt`.
  Schema.TaggedStruct("PlansRetiring", { plan: PaidPlan, endsAt: Schema.DateTimeUtc }),
  // Billing: the month's included units of `meter` are used, until `resetsAt`.
  Schema.TaggedStruct("AllowanceReached", {
    meter: Meter,
    allowed: Schema.Int,
    resetsAt: Schema.DateTimeUtc,
  }),
  // Billing: `percent` (80, then 100) of a spend cap is spent, until `resetsAt`.
  Schema.TaggedStruct("SpendCapUsed", {
    group: Schema.Literals(["assistant", "x"]),
    cap: Schema.Int,
    percent: Schema.Int,
    resetsAt: Schema.DateTimeUtc,
  }),
  // Billing: a yearly plan renews at `renewsAt`.
  Schema.TaggedStruct("SubscriptionRenewing", {
    plan: PaidPlan,
    price: Money,
    reference: Schema.optionalKey(Id),
    renewsAt: Schema.DateTimeUtc,
  }),
  // Billing: the subscription was cancelled and ends at `endsAt`.
  Schema.TaggedStruct("SubscriptionCancelled", { plan: PaidPlan, endsAt: Schema.DateTimeUtc }),
  // Billing: a consumer withdrew from the contract; `refunded` goes back to them.
  Schema.TaggedStruct("SubscriptionWithdrawn", {
    plan: PaidPlan,
    refunded: Money,
    withdrawnAt: Schema.DateTimeUtc,
  }),
  // Webhooks: Peal turned an endpoint off. Its id and its host, the one part of its address
  // that names no secret of the receiver's (absent once the endpoint is gone); never the address.
  Schema.TaggedStruct("WebhookEndpointDisabled", {
    endpointId: Id,
    host: Schema.optionalKey(Schema.NonEmptyString),
    reason: Schema.Literals(["failing", "gone"]),
  }),
  // Webhooks: deliveries to an endpoint still on failed for good. Told once a day per endpoint.
  Schema.TaggedStruct("WebhookDeliveriesFailing", {
    endpointId: Id,
    host: Schema.optionalKey(Schema.NonEmptyString),
  }),
  // Publishing: a recycling rule stopped repeating its source post.
  Schema.TaggedStruct("RecyclingEnded", {
    ruleId: Id,
    sourcePostId: PostId,
    reason: RecyclingEndReason,
  }),
  // Publishing: a feed stopped making posts. Its id only: what a feed says is other people's text.
  Schema.TaggedStruct("FeedStopped", { feedId: Id, reason: FeedStopReason }),
  // Publishing: `count` follow-ups of a rule did not go out, told together once a rule and day.
  Schema.TaggedStruct("FollowUpsNotSent", {
    ruleId: Id,
    count: Schema.Int,
    reasons: Schema.Array(FollowUpNotSentReason),
  }),
  // Publishing: a follow-up rule ended by itself.
  Schema.TaggedStruct("FollowUpRuleStopped", { ruleId: Id, reason: AutomationStopReason }),
  // Inbox: a comment rule ended by itself.
  Schema.TaggedStruct("CommentRuleStopped", { ruleId: Id, reason: AutomationStopReason }),
  // Assistant: a video the reader asked for ended, as a file of the library or why not.
  Schema.TaggedStruct("VideoGenerationEnded", {
    generationId: Id,
    mediaId: Schema.NullOr(Id),
    outcome: Schema.Literals(["succeeded", "failed"]),
    reason: Schema.NullOr(GenerationFailure),
  }),
  // Assistant: a slide video the reader asked for ended.
  Schema.TaggedStruct("SlideshowEnded", {
    slideshowId: Id,
    mediaId: Schema.NullOr(Id),
    outcome: Schema.Literals(["succeeded", "failed"]),
    reason: Schema.NullOr(GenerationFailure),
  }),
  // Ads: an ad network refused a member's sign-in; its ad accounts are no longer read.
  Schema.TaggedStruct("AdConnectionReconnectRequired", {
    network: Schema.Literals(["meta", "google"]),
  }),
  // Ads: what happened to a boost. Ids and amounts only.
  Schema.TaggedStruct("AdBoostChanged", {
    boostId: Id,
    postId: PostId,
    budget: Money,
    budgetDigits: Schema.Literals([0, 2]),
    change: Schema.Literals(["started", "ended", "failed", "budgetReached", "unconfirmed"]),
    endsAt: Schema.DateTimeUtc,
    reason: Schema.NullOr(Id),
  }),
]);
export type Kind = typeof Kind.Type;
export type KindTag = Kind["_tag"];
