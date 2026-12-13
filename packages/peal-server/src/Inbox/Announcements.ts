import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
      switch (fact._tag) {
        case "CommentsReceived": {
          yield* Effect.forEach(
            fact.commentIds,
            (commentId, n) =>
              publishEvent({
                eventId: `${fact.eventId}/${n}`,
                workspaceId: fact.workspaceId,
                occurredAt: fact.occurredAt,
                resourceId: commentId,
                socialAccountIds: [fact.socialAccountId],
                type: "comment.received",
                data: {
                  postId: fact.postId,
                  socialAccountId: fact.socialAccountId,
                  commentId,
                  threadId: fact.threadId,
                  receivedAt: fact.occurredAt,
                },
              }),
            { concurrency: 1, discard: true },
          );
          return yield* notice(fact, "comments", {
            _tag: "CommentsReceived",
            postId: fact.postId,
            threadId: fact.threadId,
            count: fact.commentIds.length,
          });
        }
        case "CommentReplied":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.commentId,
            socialAccountIds: [fact.socialAccountId],
            type: "comment.replied",
            data: {
              postId: fact.postId,
              socialAccountId: fact.socialAccountId,
              commentId: fact.commentId,
              threadId: fact.threadId,
              replyId: fact.replyId,
              permalink: fact.permalink,
              repliedAt: fact.occurredAt,
            },
          });
        case "ReviewsReceived":
          return yield* Effect.forEach(
            fact.reviewIds,
            (reviewId, n) =>
              publishEvent({
                eventId: `${fact.eventId}/${n}`,
                workspaceId: fact.workspaceId,
                occurredAt: fact.occurredAt,
                resourceId: reviewId,
                socialAccountIds: [fact.socialAccountId],
                type: "review.received",
                data: {
                  socialAccountId: fact.socialAccountId,
                  reviewId,
                  threadId: reviewId,
                  receivedAt: fact.occurredAt,
                },
              }),
            { concurrency: 1, discard: true },
          );
        case "ReviewReplied":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.reviewId,
            socialAccountIds: [fact.socialAccountId],
            type: "review.replied",
            data: {
              socialAccountId: fact.socialAccountId,
              reviewId: fact.reviewId,
              threadId: fact.reviewId,
              replyId: fact.replyId,
              repliedAt: fact.occurredAt,
            },
          });
        case "MentionReceived":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.mentionId,
            socialAccountIds: [fact.socialAccountId],
            type: "mention.received",
            data: {
              socialAccountId: fact.socialAccountId,
              platform: fact.platform,
              mentionId: fact.mentionId,
              mediaId: fact.mediaId,
              commentId: fact.commentId,
              receivedAt: fact.occurredAt,
            },
          });
        case "MessageReceived":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.conversationId,
            socialAccountIds: [fact.socialAccountId],
            type: "message.received",
            data: {
              socialAccountId: fact.socialAccountId,
              conversationId: fact.conversationId,
              messageId: fact.messageId,
              receivedAt: fact.occurredAt,
            },
          });
        case "MessageSent":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.conversationId,
            socialAccountIds: [fact.socialAccountId],
            type: "message.sent",
            data: {
              socialAccountId: fact.socialAccountId,
              conversationId: fact.conversationId,
              messageId: fact.messageId,
              sentAt: fact.occurredAt,
            },
          });
        case "MessageDelivered":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.conversationId,
            socialAccountIds: [fact.socialAccountId],
            type: "message.delivered",
            data: {
              socialAccountId: fact.socialAccountId,
              conversationId: fact.conversationId,
              messageId: fact.messageId,
              deliveredAt: fact.occurredAt,
            },
          });
        case "MessageRead":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.conversationId,
            socialAccountIds: [fact.socialAccountId],
            type: "message.read",
            data: {
              socialAccountId: fact.socialAccountId,
              conversationId: fact.conversationId,
              messageId: fact.messageId,
              readAt: fact.occurredAt,
            },
          });
        case "MessageFailed":
          return yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.conversationId,
            socialAccountIds: [fact.socialAccountId],
            type: "message.failed",
            data: {
              socialAccountId: fact.socialAccountId,
              conversationId: fact.conversationId,
              messageId: fact.messageId,
              failedAt: fact.occurredAt,
              reason: fact.reason,
            },
          });
        case "MessagesTurnedOff":
          return yield* notice(fact, "messagesOff", {
            _tag: "MessagesTurnedOff",
            socialAccountId: fact.socialAccountId,
          });
        case "CommentRuleStopped":
          return yield* notice(fact, "ruleStopped", {
            _tag: "CommentRuleStopped",
            ruleId: fact.ruleId,
            reason: fact.reason,
          });
      }
    });
    return Announcements.of({ announce: (fact) => announce(fact).pipe(Effect.provide(context)) });
  }),
);
