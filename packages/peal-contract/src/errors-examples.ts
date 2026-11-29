import { DateTime } from "effect";

import { AdAccountBusy } from "./ad-account-busy.ts";
import { AltTextTooLong } from "./alt-text-too-long.ts";
import { AssistantInputRejected } from "./assistant-input-rejected.ts";
import { CeilingCurrencyMismatch } from "./ceiling-currency-mismatch.ts";
import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import { DeletionIncomplete } from "./deletion-incomplete.ts";
import { ExternalIdTaken } from "./external-id-taken.ts";
import { FollowUpRuleTaken } from "./follow-up-rule-taken.ts";
import { maxFollowUpRulesPerWorkspace } from "./follow-up-rule.ts";
import { InboxActionFailed } from "./inbox-action-failed.ts";
import { InboxActionUnavailable } from "./inbox-action-unavailable.ts";
import { InvalidTimeZone } from "./invalid-time-zone.ts";
import { PartnerOwnsWorkspaces } from "./partner-owns-workspaces.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { PostNotRecyclable } from "./post-not-recyclable.ts";
import { QueueHasNoRoom } from "./queue-has-no-room.ts";
import { RecyclingRuleEnded } from "./recycling-rule-ended.ts";
import { maxRecyclingRulesPerWorkspace } from "./recycling.ts";
import { ReplyStatusConflict } from "./reply-status-conflict.ts";
import { TooManyCommentRules } from "./too-many-comment-rules.ts";
import { TooManyFeeds } from "./too-many-feeds.ts";
import { TooManyFollowUpRules } from "./too-many-follow-up-rules.ts";
import { TooManyRecyclingRules } from "./too-many-recycling-rules.ts";
import { TooManyRequests } from "./too-many-requests.ts";
import { TooManyWebhookEndpoints } from "./too-many-webhook-endpoints.ts";
import { TranscriptionRejected } from "./transcription-rejected.ts";
import { UsageAllowanceReached } from "./usage-allowance-reached.ts";
import { WorkspaceBusy } from "./workspace-busy.ts";

/** Examples of the errors components. */
export const errorsExamples: readonly ComponentExample[] = [
  example(
    "AdAccountBusyEncoded",
    AdAccountBusy,
    new AdAccountBusy({
      boosts: 2,
      code: "ad_account_busy",
      message:
        "The ad account has 2 boosts running or being made. Stop them before disconnecting it.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f01",
    })
  ),
  example(
    "AltTextTooLongEncoded",
    AltTextTooLong,
    new AltTextTooLong({
      code: "alt_text_too_long",
      maxLength: 2000,
      message: "The description is longer than 2000 characters.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f02",
    })
  ),
  example(
    "AssistantInputRejectedEncoded",
    AssistantInputRejected,
    new AssistantInputRejected({
      code: "assistant_input_rejected",
      maxLength: 5000,
      message: "The text is blank.",
      reason: "empty",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f03",
    })
  ),
  example(
    "CeilingCurrencyMismatchEncoded",
    CeilingCurrencyMismatch,
    new CeilingCurrencyMismatch({
      accountCurrency: "EUR",
      code: "ceiling_currency_mismatch",
      message: "The ceiling is in USD, and the ad account spends in EUR.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f04",
    })
  ),
  example(
    "DeletionIncompleteEncoded",
    DeletionIncomplete,
    new DeletionIncomplete({
      code: "deletion_incomplete",
      message:
        "1 subscription was cancelled, then the deletion failed. Nothing was deleted; send the deletion again.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f05",
      subscriptionsCancelled: 1,
    })
  ),
  example(
    "ExternalIdTakenEncoded",
    ExternalIdTaken,
    new ExternalIdTaken({
      code: "external_id_taken",
      message: "Another workspace of the partner has this external id.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f06",
      workspaceId: "019a5e21-8f3a-7c42-9d1e-6a7b8c9d0e11",
    })
  ),
  example(
    "InboxActionFailedEncoded",
    InboxActionFailed,
    new InboxActionFailed({
      code: "inbox_action_failed",
      message:
        "The platform asked to slow down. Nothing changed; try again later.",
      reason: "rateLimited",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f07",
    })
  ),
  example(
    "InboxActionUnavailableEncoded",
    InboxActionUnavailable,
    new InboxActionUnavailable({
      ability: "send",
      closedAt: DateTime.makeUnsafe("2026-11-20T14:05:00Z"),
      code: "inbox_action_unavailable",
      message:
        "The platform no longer takes an answer to this conversation: its window shut 24 hours after the last message.",
      reason: "windowClosed",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f08",
      standing: "unsupported",
    })
  ),
  example(
    "InvalidTimeZoneEncoded",
    InvalidTimeZone,
    new InvalidTimeZone({
      code: "invalid_time_zone",
      message: "+01:00 is not an IANA time zone, such as Europe/Paris.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f09",
      timeZone: "+01:00",
    })
  ),
  example(
    "PartnerOwnsWorkspacesEncoded",
    PartnerOwnsWorkspaces,
    new PartnerOwnsWorkspaces({
      code: "partner_owns_workspaces",
      message: "The partner account still owns 3 workspaces.",
      owned: 3,
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f0a",
    })
  ),
  example(
    "PlanLimitReachedEncoded",
    PlanLimitReached,
    new PlanLimitReached({
      allowed: 2,
      billingUrl:
        "https://app.example.com/workspaces/019a5e21-8f3a-7c42-9d1e-6a7b8c9d0e11/settings/billing",
      code: "plan_limit_reached",
      limit: "channels",
      message:
        "The free plan connects 2 accounts. Add a payment method to connect more.",
      plan: "free",
      planWithRoom: "payAsYouGo",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f0b",
      used: 2,
    })
  ),
  example(
    "QueueHasNoRoomEncoded",
    QueueHasNoRoom,
    new QueueHasNoRoom({
      code: "queue_has_no_room",
      message: "The queue has no slot. Add slots to it, or choose a time.",
      queueId: "019a5f32-1d2e-7b53-8a4f-2c3d4e5f6a12",
      reason: "noSlots",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f0c",
    })
  ),
  example(
    "RecyclingRuleEndedEncoded",
    RecyclingRuleEnded,
    new RecyclingRuleEnded({
      code: "recycling_rule_ended",
      message: "The rule ended: its queue has no free slot.",
      reason: "queueFull",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f0d",
    })
  ),
  example(
    "ReplyStatusConflictEncoded",
    ReplyStatusConflict,
    new ReplyStatusConflict({
      code: "reply_status_conflict",
      message: "Only an unconfirmed reply is confirmed. This one was sent.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f0e",
      status: "sent",
    })
  ),
  example(
    "TooManyCommentRulesEncoded",
    TooManyCommentRules,
    new TooManyCommentRules({
      allowed: 100,
      code: "too_many_comment_rules",
      message:
        "The workspace keeps 100 comment rules active or paused. Stop one before starting another.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f0f",
    })
  ),
  example(
    "TooManyFeedsEncoded",
    TooManyFeeds,
    new TooManyFeeds({
      allowed: 10,
      code: "too_many_feeds",
      message:
        "The workspace follows 10 feeds. Delete one before adding another.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f10",
    })
  ),
  example(
    "TooManyRequestsEncoded",
    TooManyRequests,
    new TooManyRequests({
      code: "too_many_requests",
      limit: 600,
      message:
        "This credential sent more than 600 requests in 60 seconds. Try again in 12 seconds.",
      policy: "default",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f11",
      retryAfterSeconds: 12,
      windowSeconds: 60,
    })
  ),
  example(
    "TooManyWebhookEndpointsEncoded",
    TooManyWebhookEndpoints,
    new TooManyWebhookEndpoints({
      allowed: 10,
      code: "too_many_webhook_endpoints",
      message:
        "The workspace has 10 webhook endpoints. Delete one before adding another.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f12",
    })
  ),
  example(
    "TranscriptionRejectedEncoded",
    TranscriptionRejected,
    new TranscriptionRejected({
      code: "transcription_rejected",
      maxBytes: 25_000_000,
      message: "The file is larger than a transcript takes.",
      reason: "tooLarge",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f13",
    })
  ),
  example(
    "UsageAllowanceReachedEncoded",
    UsageAllowanceReached,
    new UsageAllowanceReached({
      allowed: 100,
      billingUrl:
        "https://app.example.com/workspaces/019a5e21-8f3a-7c42-9d1e-6a7b8c9d0e11/settings/billing",
      code: "usage_allowance_reached",
      message:
        "The billing account used its 100 outbound messages of the month. Add a payment method to send more.",
      meter: "outboundMessages",
      reason: "paymentMethodRequired",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f14",
      resetsAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
      used: 100,
    })
  ),
  example(
    "WorkspaceBusyEncoded",
    WorkspaceBusy,
    new WorkspaceBusy({
      code: "workspace_busy",
      message:
        "A post of the workspace is being published. Try again in a few minutes.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f15",
      workspaceId: "019a5e21-8f3a-7c42-9d1e-6a7b8c9d0e11",
    })
  ),
  example(
    "FollowUpRuleTakenEncoded",
    FollowUpRuleTaken,
    new FollowUpRuleTaken({
      code: "follow_up_rule_taken",
      message:
        "The post already has a follow-up rule that has not ended. Change that one, or stop it first. Nothing was started.",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f31",
      ruleId: "019a6f21-8a3b-7c4d-9e5f-0a1b2c3d4e51",
    })
  ),
  example(
    "TooManyFollowUpRulesEncoded",
    TooManyFollowUpRules,
    new TooManyFollowUpRules({
      allowed: maxFollowUpRulesPerWorkspace,
      code: "too_many_follow_up_rules",
      message: `The workspace keeps ${String(maxFollowUpRulesPerWorkspace)} follow-up rules active or paused, the most it may. Stop one before starting another. Nothing was started.`,
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f32",
    })
  ),
  example(
    "PostNotRecyclableEncoded",
    PostNotRecyclable,
    new PostNotRecyclable({
      code: "post_not_recyclable",
      message: "The post is a draft, so it cannot repeat. Nothing was started.",
      postId: "019a6d2e-4c1b-7a3f-8e2d-1b9c4f7a2e10",
      reason: "draft",
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f33",
    })
  ),
  example(
    "TooManyRecyclingRulesEncoded",
    TooManyRecyclingRules,
    new TooManyRecyclingRules({
      allowed: maxRecyclingRulesPerWorkspace,
      code: "too_many_recycling_rules",
      message: `The workspace keeps ${String(maxRecyclingRulesPerWorkspace)} recycling rules active or paused, the most it may. Stop one before starting another. Nothing was started.`,
      requestId: "019a7b10-3c4d-7a21-8e5f-1b2c3d4e5f34",
    })
  ),
];
