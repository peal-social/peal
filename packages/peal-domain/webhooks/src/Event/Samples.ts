import type * as DateTime from "effect/DateTime";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { Payload, SubscribableType } from "./Catalogue.ts";

// Made-up events, one per type a member can test an endpoint with. Their
// ids name nothing: they are sent with `sample: true`, and a receiver never
// acts on one. Typed so a new type does not compile until it has a sample.

const postId = PostId.make("00000000-0000-4000-8000-000000000001");
const socialAccountId = SocialAccountId.make("00000000-0000-4000-8000-000000000002");
const targetId = PostTargetId.make("00000000-0000-4000-8000-000000000003");
const target = { socialAccountId, platform: "mastodon", targetId };
const onSocialAccount = { postId, ...target, parts: { count: 1, live: 1 }, round: 1 };
const socialAccount = { socialAccountId, platform: "mastodon" };
const comment = {
  postId,
  socialAccountId,
  commentId: "00000000-0000-4000-8000-000000000004",
  threadId: "00000000-0000-4000-8000-000000000005",
};
const review = {
  socialAccountId,
  reviewId: "00000000-0000-4000-8000-000000000006",
  threadId: "00000000-0000-4000-8000-000000000005",
};
const conversation = {
  socialAccountId,
  conversationId: "00000000-0000-4000-8000-000000000007",
  messageId: "00000000-0000-4000-8000-000000000008",
};
const article = {
  articleId: "00000000-0000-4000-8000-000000000009",
  socialAccountId,
  platform: "wordpress",
};
const mediaId = MediaAssetId.make("00000000-0000-4000-8000-00000000000a");

type Of<T extends SubscribableType> = Extract<Payload, { readonly type: T }>;

const boost =
  <T extends SubscribableType>(type: T, state: string) =>
  (at: DateTime.Utc) =>
    ({
      type,
      data: {
        postId,
        boostId: "00000000-0000-4000-8000-00000000000b",
        adAccountId: "act_synthetic",
        budget: { amount: 5000, kind: "total" },
        committed: 5000,
        currency: "USD",
        endsAt: at,
        reason: type === "boost.failed" ? "rejectedByNetwork" : null,
        state,
      },
    }) as Of<T>;

const samples = {
  "post.scheduled": (at) => ({
    type: "post.scheduled",
    data: { postId, scheduledAt: at, timeZone: "Europe/Paris", targets: [target] },
  }),
  "post.unscheduled": () => ({ type: "post.unscheduled", data: { postId } }),
  "post.published": (at) => ({
    type: "post.published",
    data: { ...onSocialAccount, permalink: "https://social.example/@peal/1", publishedAt: at },
  }),
  "post.failed": (at) => ({
    type: "post.failed",
    data: { ...onSocialAccount, failedAt: at, reason: "mediaRejected" },
  }),
  "post.unconfirmed": (at) => ({
    type: "post.unconfirmed",
    data: { ...onSocialAccount, attemptedAt: at, reason: "noResponse" },
  }),
  "post.cancelled": (at) => ({
    type: "post.cancelled",
    data: { postId, cancelledAt: at, scope: "post", targets: [target] },
  }),
  "post.finished": (at) => ({
    type: "post.finished",
    data: {
      postId,
      finishedAt: at,
      outcome: "published",
      round: 1,
      targets: [
        {
          ...target,
          status: "published",
          failureReason: null,
          permalink: "https://social.example/@peal/1",
        },
      ],
    },
  }),
  "post.unpublished": (at) => ({
    type: "post.unpublished",
    data: { postId, ...target, alreadyGone: false, removedAt: at },
  }),
  "post.unpublish_failed": (at) => ({
    type: "post.unpublish_failed",
    data: { postId, ...target, code: "unavailable", failedAt: at },
  }),
  "post.edited": (at) => ({
    type: "post.edited",
    data: { postId, ...target, editedAt: at, part: 0 },
  }),
  "post.edit_failed": (at) => ({
    type: "post.edit_failed",
    data: { postId, ...target, code: "postGone", failedAt: at, part: 0 },
  }),
  "post.approval_requested": (at) => ({
    type: "post.approval_requested",
    data: { postId, scheduledAt: at },
  }),
  "post.approved": () => ({ type: "post.approved", data: { postId, by: "member", late: false } }),
  "post.changes_requested": () => ({
    type: "post.changes_requested",
    data: { postId, by: "member" },
  }),
  "social_account.connected": () => ({
    type: "social_account.connected",
    data: { ...socialAccount, reconnected: false },
  }),
  "social_account.disconnected": () => ({
    type: "social_account.disconnected",
    data: socialAccount,
  }),
  "social_account.reconnect_needed": () => ({
    type: "social_account.reconnect_needed",
    data: socialAccount,
  }),
  "social_account.disabled": () => ({ type: "social_account.disabled", data: socialAccount }),
  "social_account.enabled": () => ({ type: "social_account.enabled", data: socialAccount }),
  "social_account.expiring": (at) => ({
    type: "social_account.expiring",
    data: { ...socialAccount, expiresAt: at },
  }),
  "media.ready": () => ({ type: "media.ready", data: { mediaId, contentType: "image/png" } }),
  "media.failed": () => ({ type: "media.failed", data: { mediaId, reason: "unreadable" } }),
  "comment.received": (at) => ({ type: "comment.received", data: { ...comment, receivedAt: at } }),
  "comment.replied": (at) => ({
    type: "comment.replied",
    data: {
      ...comment,
      replyId: "00000000-0000-4000-8000-00000000000c",
      permalink: null,
      repliedAt: at,
    },
  }),
  "review.received": (at) => ({ type: "review.received", data: { ...review, receivedAt: at } }),
  "review.replied": (at) => ({
    type: "review.replied",
    data: { ...review, replyId: "00000000-0000-4000-8000-00000000000c", repliedAt: at },
  }),
  "mention.received": (at) => ({
    type: "mention.received",
    data: {
      socialAccountId,
      platform: "instagram",
      mentionId: "00000000-0000-4000-8000-00000000000e",
      mediaId: "synthetic-media-1",
      commentId: null,
      receivedAt: at,
    },
  }),
  "message.received": (at) => ({
    type: "message.received",
    data: { ...conversation, receivedAt: at },
  }),
  "message.sent": (at) => ({ type: "message.sent", data: { ...conversation, sentAt: at } }),
  "message.delivered": (at) => ({
    type: "message.delivered",
    data: { ...conversation, deliveredAt: at },
  }),
  "message.read": (at) => ({ type: "message.read", data: { ...conversation, readAt: at } }),
  "message.failed": (at) => ({
    type: "message.failed",
    data: { ...conversation, failedAt: at, reason: "windowClosed" },
  }),
  "boost.started": boost("boost.started", "active"),
  "boost.paused": boost("boost.paused", "paused"),
  "boost.resumed": boost("boost.resumed", "active"),
  "boost.stopped": boost("boost.stopped", "stopped"),
  "boost.ended": boost("boost.ended", "ended"),
  "boost.failed": boost("boost.failed", "failed"),
  "boost.unconfirmed": boost("boost.unconfirmed", "unconfirmed"),
  "boost.budget_reached": boost("boost.budget_reached", "ended"),
  "article.published": (at) => ({
    type: "article.published",
    data: {
      ...article,
      permalink: "https://site.example/a-synthetic-article",
      platformPostId: "42",
      publishedAt: at,
      siteStatus: "published",
    },
  }),
  "article.failed": (at) => ({
    type: "article.failed",
    data: { ...article, code: null, failedAt: at, reason: "unavailable" },
  }),
  "analytics.synced": (at) => ({
    type: "analytics.synced",
    data: {
      kind: "post",
      ...socialAccount,
      targetId,
      syncedAt: at,
    },
  }),
  "lead.received": (at) => ({
    type: "lead.received",
    data: {
      leadId: "lead_synthetic_01",
      formId: "form_synthetic_01",
      adAccountId: "meta:2001@ws_synthetic",
      adId: "ad_synthetic_01",
      network: "meta",
      isTest: true,
      receivedAt: at,
    },
  }),
  "workflow.run.started": (at) => ({
    type: "workflow.run.started",
    data: {
      workflowId: "wf_00000000-0000-4000-8000-000000000001",
      executionId: "exec_00000000-0000-4000-8000-000000000001",
      triggerType: "inbound_message",
      startedAt: at,
    },
  }),
  "workflow.run.completed": (at) => ({
    type: "workflow.run.completed",
    data: {
      workflowId: "wf_00000000-0000-4000-8000-000000000001",
      executionId: "exec_00000000-0000-4000-8000-000000000001",
      triggerType: "inbound_message",
      stepsExecuted: 3,
      completedAt: at,
    },
  }),
  "workflow.run.failed": (at) => ({
    type: "workflow.run.failed",
    data: {
      workflowId: "wf_00000000-0000-4000-8000-000000000001",
      executionId: "exec_00000000-0000-4000-8000-000000000001",
      triggerType: "inbound_message",
      errorCode: "action_failed",
      failedAt: at,
    },
  }),
} satisfies { readonly [T in SubscribableType]: (at: DateTime.Utc) => Of<T> };

/** A made-up event of the type, happening at `at`. */
export const sampleOf = (type: SubscribableType, at: DateTime.Utc): Payload => samples[type](at);
