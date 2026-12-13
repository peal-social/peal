import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { Announcements, type Fact } from "peal-domain-inbox/Announcements";
import { Kind } from "peal-domain-notifications/Notice/Kind";
import type { PostId } from "peal-domain-shared/Post.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

type InboxNoticeInput =
  | {
      readonly _tag: "CommentsReceived";
      readonly postId: PostId | null;
      readonly threadId: string;
      readonly count: number;
    }
  | { readonly _tag: "MessagesTurnedOff"; readonly socialAccountId: SocialAccountId }
  | { readonly _tag: "CommentRuleStopped"; readonly ruleId: string; readonly reason: string };

const decodeKind = Schema.decodeUnknownEffect(Kind);

/**
 * The inbox's `Announcements`, over the webhooks' and notifications'
 * internal clients, each command under an id made from the fact's event:
 *
 * - `CommentsReceived`: `comment.received` for each comment
 *   (`webhook:<eventId>/<n>`), and one notice with their count
 *   (`inbox:comments:<eventId>`);
 * - `CommentReplied`, `ReviewReplied`, `MessageSent`: `comment.replied`,
 *   `review.replied`, `message.sent` (`webhook:<eventId>`); a review has no
 *   thread of its own, so its thread is the review;
 * - `MessagesTurnedOff`, `CommentRuleStopped`: their notice
 *   (`inbox:<fact>:<eventId>`).
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Publishing | Issuing>();

    const notice = (fact: Fact, name: string, kind: InboxNoticeInput) =>
      Effect.flatMap(decodeKind(kind).pipe(Effect.orDie), (decoded) =>
        issueNotice({
          noticeId: `inbox:${name}:${fact.eventId}`,
          workspaceId: fact.workspaceId,
          kind: decoded,
        }),
      );
    const announce = Effect.fn("Inbox.announce")(function* (fact: Fact) {
      return yield* Match.valueTags(fact, {
        CommentsReceived: (f) =>
          Effect.forEach(
            f.commentIds,
            (commentId, n) =>
              publishEvent({
                eventId: `${f.eventId}/${n}`,
                workspaceId: f.workspaceId,
                occurredAt: f.occurredAt,
                resourceId: commentId,
                socialAccountIds: [f.socialAccountId],
                type: "comment.received",
                data: {
                  postId: f.postId,
                  socialAccountId: f.socialAccountId,
                  commentId,
                  threadId: f.threadId,
                  receivedAt: f.occurredAt,
                },
              }),
            { concurrency: 1, discard: true },
          ).pipe(
            Effect.andThen(
              notice(f, "comments", {
                _tag: "CommentsReceived",
                postId: f.postId,
                threadId: f.threadId,
                count: f.commentIds.length,
              }),
            ),
          ),
        CommentReplied: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.commentId,
            socialAccountIds: [f.socialAccountId],
            type: "comment.replied",
            data: {
              postId: f.postId,
              socialAccountId: f.socialAccountId,
              commentId: f.commentId,
              threadId: f.threadId,
              replyId: f.replyId,
              permalink: f.permalink,
              repliedAt: f.occurredAt,
            },
          }),
        ReviewsReceived: (f) =>
          Effect.forEach(
            f.reviewIds,
            (reviewId, n) =>
              publishEvent({
                eventId: `${f.eventId}/${n}`,
                workspaceId: f.workspaceId,
                occurredAt: f.occurredAt,
                resourceId: reviewId,
                socialAccountIds: [f.socialAccountId],
                type: "review.received",
                data: {
                  socialAccountId: f.socialAccountId,
                  reviewId,
                  threadId: reviewId,
                  receivedAt: f.occurredAt,
                },
              }),
            { concurrency: 1, discard: true },
          ),
        ReviewReplied: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.reviewId,
            socialAccountIds: [f.socialAccountId],
            type: "review.replied",
            data: {
              socialAccountId: f.socialAccountId,
              reviewId: f.reviewId,
              threadId: f.reviewId,
              replyId: f.replyId,
              repliedAt: f.occurredAt,
            },
          }),
        MentionReceived: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.mentionId,
            socialAccountIds: [f.socialAccountId],
            type: "mention.received",
            data: {
              socialAccountId: f.socialAccountId,
              platform: f.platform,
              mentionId: f.mentionId,
              mediaId: f.mediaId,
              commentId: f.commentId,
              receivedAt: f.occurredAt,
            },
          }),
        MessageReceived: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.conversationId,
            socialAccountIds: [f.socialAccountId],
            type: "message.received",
            data: {
              socialAccountId: f.socialAccountId,
              conversationId: f.conversationId,
              messageId: f.messageId,
              receivedAt: f.occurredAt,
            },
          }),
        MessageSent: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.conversationId,
            socialAccountIds: [f.socialAccountId],
            type: "message.sent",
            data: {
              socialAccountId: f.socialAccountId,
              conversationId: f.conversationId,
              messageId: f.messageId,
              sentAt: f.occurredAt,
            },
          }),
        MessageDelivered: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.conversationId,
            socialAccountIds: [f.socialAccountId],
            type: "message.delivered",
            data: {
              socialAccountId: f.socialAccountId,
              conversationId: f.conversationId,
              messageId: f.messageId,
              deliveredAt: f.occurredAt,
            },
          }),
        MessageRead: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.conversationId,
            socialAccountIds: [f.socialAccountId],
            type: "message.read",
            data: {
              socialAccountId: f.socialAccountId,
              conversationId: f.conversationId,
              messageId: f.messageId,
              readAt: f.occurredAt,
            },
          }),
        MessageFailed: (f) =>
          publishEvent({
            eventId: f.eventId,
            workspaceId: f.workspaceId,
            occurredAt: f.occurredAt,
            resourceId: f.conversationId,
            socialAccountIds: [f.socialAccountId],
            type: "message.failed",
            data: {
              socialAccountId: f.socialAccountId,
              conversationId: f.conversationId,
              messageId: f.messageId,
              failedAt: f.occurredAt,
              reason: f.reason,
            },
          }),
        MessagesTurnedOff: (f) =>
          notice(f, "messagesOff", {
            _tag: "MessagesTurnedOff",
            socialAccountId: f.socialAccountId,
          }),
        CommentRuleStopped: (f) =>
          notice(f, "ruleStopped", {
            _tag: "CommentRuleStopped",
            ruleId: f.ruleId,
            reason: f.reason,
          }),
      });
    });
    return Announcements.of({ announce: (fact) => announce(fact).pipe(Effect.provide(context)) });
  }),
);
