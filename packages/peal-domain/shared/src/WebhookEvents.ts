import * as Schema from "effect/Schema";
import { MediaAssetId } from "./MediaAsset.id.ts";
import { PostId } from "./Post.id.ts";
import { PostTargetId } from "./PostTarget.id.ts";
import { SocialAccountId } from "./SocialAccount.id.ts";
import { WorkspaceId } from "./Workspace.id.ts";

// What Peal sends to endpoints: each event's `type` and its `data`. Public
// contract with customers: a type, or a field of one, is added, never
// renamed or removed; a change receivers could not read is a new `version`
// sent beside the old. Ids, states, codes, instants and permalinks only:
// never what a post says, a file, a handle or a name, which a receiver
// reads through the API. The workspace's id is added to every `data` when
// the body is written (`Body.ts`), so no sender repeats it.
//
// The webhooks model tells and stores these events, and the public API
// (peal-contract) documents them, so they live here where both can name
// them. `deliveryOf` gives the whole body a delivery carries: the webhooks
// model's `Body.ts` writes every body through it, and the contract
// documents the same schema.
//
// Reason and state codes are plain strings here: each is the code the model
// that tells the event decided, and the API reference lists them.

const instant = Schema.DateTimeUtc;

/** A post on one of its social accounts. `platform` is null once the social account was disconnected. */
export const Target = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Schema.NullOr(Schema.String),
  targetId: PostTargetId,
});

/** How many parts a post has on one social account, and how many of them are live. */
const Parts = Schema.Struct({ count: Schema.Int, live: Schema.Int });

const onSocialAccount = { postId: PostId, ...Target.fields, parts: Parts, round: Schema.Int };

/** A post's result on one of its social accounts, once it has one. */
export const FinishedTarget = Schema.Struct({
  ...Target.fields,
  status: Schema.Literals(["published", "failed", "unconfirmed", "cancelled"]),
  failureReason: Schema.NullOr(Schema.String),
  permalink: Schema.NullOr(Schema.String),
});

/** Who decided on an approval, by kind only. */
const Party = Schema.Literals(["member", "visitor", "application"]);

const socialAccount = { socialAccountId: SocialAccountId, platform: Schema.String };

const comment = {
  postId: Schema.NullOr(PostId),
  socialAccountId: SocialAccountId,
  commentId: Schema.String,
  threadId: Schema.String,
};

const review = {
  socialAccountId: SocialAccountId,
  reviewId: Schema.String,
  threadId: Schema.String,
};

const mention = {
  socialAccountId: SocialAccountId,
  platform: Schema.String,
  mentionId: Schema.String,
  mediaId: Schema.NullOr(Schema.String),
  commentId: Schema.NullOr(Schema.String),
};

const conversation = {
  socialAccountId: SocialAccountId,
  conversationId: Schema.String,
  messageId: Schema.String,
};

const article = {
  articleId: Schema.String,
  socialAccountId: SocialAccountId,
  platform: Schema.NullOr(Schema.String),
};

/** What every boost event tells. Never who it is shown to. */
const Boost = Schema.Struct({
  postId: PostId,
  boostId: Schema.String,
  adAccountId: Schema.String,
  budget: Schema.Struct({ amount: Schema.Int, kind: Schema.Literals(["total", "daily"]) }),
  committed: Schema.Int,
  currency: Schema.String,
  endsAt: instant,
  reason: Schema.NullOr(Schema.String),
  state: Schema.String,
});

const event = <Type extends string, Fields extends Schema.Struct.Fields>(
  type: Type,
  data: Fields,
) => Schema.Struct({ type: Schema.Literal(type), data: Schema.Struct(data) });

const boost = <Type extends string>(type: Type) =>
  Schema.Struct({ type: Schema.Literal(type), data: Boost });

/**
 * Every event an endpoint can subscribe to, with its data. The model each
 * comes from is in the webhooks model's report and in its `PublishEvent`
 * command's description.
 */
export const Subscribable = [
  event("post.scheduled", {
    postId: PostId,
    scheduledAt: instant,
    timeZone: Schema.String,
    targets: Schema.Array(Target),
  }),
  event("post.unscheduled", { postId: PostId }),
  event("post.published", {
    ...onSocialAccount,
    permalink: Schema.NullOr(Schema.String),
    publishedAt: instant,
  }),
  event("post.failed", { ...onSocialAccount, failedAt: instant, reason: Schema.String }),
  event("post.unconfirmed", { ...onSocialAccount, attemptedAt: instant, reason: Schema.String }),
  event("post.cancelled", {
    postId: PostId,
    cancelledAt: instant,
    scope: Schema.Literals(["post", "target"]),
    targets: Schema.Array(Target),
  }),
  event("post.finished", {
    postId: PostId,
    finishedAt: instant,
    outcome: Schema.String,
    round: Schema.Int,
    targets: Schema.Array(FinishedTarget),
  }),
  event("post.unpublished", {
    postId: PostId,
    ...Target.fields,
    alreadyGone: Schema.Boolean,
    removedAt: instant,
  }),
  event("post.unpublish_failed", {
    postId: PostId,
    ...Target.fields,
    code: Schema.String,
    failedAt: instant,
  }),
  event("post.edited", { postId: PostId, ...Target.fields, editedAt: instant, part: Schema.Int }),
  event("post.edit_failed", {
    postId: PostId,
    ...Target.fields,
    code: Schema.String,
    failedAt: instant,
    part: Schema.Int,
  }),
  event("post.approval_requested", { postId: PostId, scheduledAt: instant }),
  event("post.approved", { postId: PostId, by: Party, late: Schema.Boolean }),
  event("post.changes_requested", { postId: PostId, by: Party }),
  event("social_account.connected", { ...socialAccount, reconnected: Schema.Boolean }),
  event("social_account.disconnected", socialAccount),
  event("social_account.reconnect_needed", socialAccount),
  event("social_account.disabled", socialAccount),
  event("social_account.enabled", socialAccount),
  event("social_account.expiring", { ...socialAccount, expiresAt: instant }),
  event("media.ready", { mediaId: MediaAssetId, contentType: Schema.String }),
  event("media.failed", { mediaId: MediaAssetId, reason: Schema.String }),
  event("comment.received", { ...comment, receivedAt: instant }),
  event("comment.replied", {
    ...comment,
    replyId: Schema.String,
    permalink: Schema.NullOr(Schema.String),
    repliedAt: instant,
  }),
  event("review.received", { ...review, receivedAt: instant }),
  event("review.replied", { ...review, replyId: Schema.String, repliedAt: instant }),
  event("mention.received", { ...mention, receivedAt: instant }),
  event("message.received", { ...conversation, receivedAt: instant }),
  event("message.sent", { ...conversation, sentAt: instant }),
  event("message.delivered", { ...conversation, deliveredAt: instant }),
  event("message.read", { ...conversation, readAt: instant }),
  event("message.failed", { ...conversation, failedAt: instant, reason: Schema.String }),
  boost("boost.started"),
  boost("boost.paused"),
  boost("boost.resumed"),
  boost("boost.stopped"),
  boost("boost.ended"),
  boost("boost.failed"),
  boost("boost.unconfirmed"),
  boost("boost.budget_reached"),
  event("article.published", {
    ...article,
    permalink: Schema.NullOr(Schema.String),
    platformPostId: Schema.String,
    publishedAt: instant,
    siteStatus: Schema.String,
  }),
  event("article.failed", {
    ...article,
    code: Schema.NullOr(Schema.String),
    failedAt: instant,
    reason: Schema.String,
  }),
  event("analytics.synced", {
    kind: Schema.Literals(["post", "socialAccount"]),
    socialAccountId: SocialAccountId,
    platform: Schema.String,
    targetId: Schema.NullOr(PostTargetId),
    syncedAt: instant,
  }),
  event("lead.received", {
    leadId: Schema.String,
    formId: Schema.String,
    adAccountId: Schema.String,
    adId: Schema.NullOr(Schema.String),
    network: Schema.String,
    isTest: Schema.Boolean,
    receivedAt: instant,
  }),
  event("workflow.run.started", {
    workflowId: Schema.String,
    executionId: Schema.String,
    triggerType: Schema.String,
    startedAt: instant,
  }),
  event("workflow.run.completed", {
    workflowId: Schema.String,
    executionId: Schema.String,
    triggerType: Schema.String,
    stepsExecuted: Schema.Int,
    completedAt: instant,
  }),
  event("workflow.run.failed", {
    workflowId: Schema.String,
    executionId: Schema.String,
    triggerType: Schema.String,
    errorCode: Schema.String,
    failedAt: instant,
  }),
] as const;

/**
 * An endpoint's id as text: the webhooks model brands its `EndpointId` on
 * this schema, so the two keep one set of limits.
 */
export const EndpointIdText = Schema.NonEmptyString.check(Schema.isMaxLength(128));

/** The event a member asks for on one endpoint, whatever it subscribes to. */
export const Test = event("webhook.test", {
  endpointId: EndpointIdText,
});

/** An event another model tells, with its data: any but the test. */
export const Told = Schema.Union([...Subscribable]);
export type Told = typeof Told.Type;

/** An event Peal sends, with its data. */
export const Payload = Schema.Union([...Subscribable, Test]);
export type Payload = typeof Payload.Type;

/** The types an endpoint can subscribe to, in the catalogue's order (a test keeps it equal to `Subscribable`). */
export const SubscribableType = Schema.Literals([
  "post.scheduled",
  "post.unscheduled",
  "post.published",
  "post.failed",
  "post.unconfirmed",
  "post.cancelled",
  "post.finished",
  "post.unpublished",
  "post.unpublish_failed",
  "post.edited",
  "post.edit_failed",
  "post.approval_requested",
  "post.approved",
  "post.changes_requested",
  "social_account.connected",
  "social_account.disconnected",
  "social_account.reconnect_needed",
  "social_account.disabled",
  "social_account.enabled",
  "social_account.expiring",
  "media.ready",
  "media.failed",
  "comment.received",
  "comment.replied",
  "review.received",
  "review.replied",
  "mention.received",
  "message.received",
  "message.sent",
  "message.delivered",
  "message.read",
  "message.failed",
  "boost.started",
  "boost.paused",
  "boost.resumed",
  "boost.stopped",
  "boost.ended",
  "boost.failed",
  "boost.unconfirmed",
  "boost.budget_reached",
  "article.published",
  "article.failed",
  "analytics.synced",
  "lead.received",
  "workflow.run.started",
  "workflow.run.completed",
  "workflow.run.failed",
]);
export type SubscribableType = typeof SubscribableType.Type;

/** Every event type, the test included. */
export const EventType = Schema.Literals([...SubscribableType.literals, "webhook.test"]);
export type EventType = typeof EventType.Type;

/** The version of every event's `data` so far. */
export const version = 1;

type AnyPayload = (typeof Payload.members)[number];

/**
 * The body a delivery of one payload schema carries: its `type`, its `data`
 * with the workspace's id first, the event's `id`, the `timestamp` it
 * happened at, the `version` of its data, `workspaceExternalId` (null for
 * now, text once workspaces a partner owns exist again) and,
 * on a test event of a type, `sample: true`. Keys are written in this order.
 */
export const deliveryOf = <P extends AnyPayload>(payload: P) =>
  Schema.Struct({
    type: payload.fields.type,
    data: Schema.Struct({ workspaceId: WorkspaceId, ...payload.fields.data.fields }),
    id: Schema.String,
    timestamp: Schema.DateTimeUtc,
    version: Schema.Literal(version),
    workspaceExternalId: Schema.NullOr(Schema.String),
    sample: Schema.optionalKey(Schema.Literal(true)),
  });

/** The body of every event type, one per payload schema, in the catalogue's order. */
export const Deliveries = Payload.members.map(deliveryOf);

/** The body a delivery carries, whatever its type. */
export const Delivery = Schema.Union(Deliveries);
export type Delivery = typeof Delivery.Type;
