import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import { answered, blocking, Comment, privateAnswered } from "../Comment/Comment.aggregate.ts";
import { ModerationRequested } from "../Comment/ModerateComment.command.ts";
import { CommentReactionRequested } from "../Comment/ReactToComment.command.ts";
import { privateReplyIdOf, replyIdOf } from "../Comment/Reply.id.ts";
import { PrivateReplyWritten } from "../Comment/ReplyPrivately.command.ts";
import { ReplyWritten } from "../Comment/ReplyWritten.event.ts";
import {
  automationAllowed,
  likeCommentAllowed,
  moderationAllowed,
  privateRepliesAllowed,
  privateReplyWindow,
} from "../Platform.ts";
import {
  SocialAccount,
  maxSocialAccountRepliesPerDay,
  repliesOn as socialAccountRepliesOn,
} from "../SocialAccount/SocialAccount.aggregate.ts";
import { SocialAccountReplied } from "../SocialAccount/SocialAccountReplied.event.ts";
import { dmRichPayloadOf } from "./Actions.ts";
import { AnswerComment, AutomationSkipped, AutomationTriggered } from "./AnswerComment.command.ts";
import {
  actionsOf,
  audienceOf,
  Automation,
  commentReplyOf,
  dmOf,
  publicReplyPolicyOf,
  repeatPolicyOf,
  repliesOn,
  triggersOf,
} from "./Automation.aggregate.ts";
import { pickVariation } from "./Template.ts";
import { covers, maxRepliesPerDay } from "./Trigger.ts";

/**
 * Answer a comment for an automation, as one decision across the
 * automation, the comment and its social account, which replaces the old
 * advisory locks (the automation's day, then the social account's day) and the
 * table of claims: every instance commits, or none.
 *
 * Nothing is recorded for a comment the automation must not look at: it is
 * paused, ended or of another workspace, does not cover the post or the
 * social account, the comment was written before it answers from, the platform
 * forbids an app to answer by itself, or it looked at the comment already.
 * A comment it may answer but leaves records why (`AutomationSkipped`).
 */
export class Answering extends Domain.Decision(AnswerComment, {
  reads: { automation: Automation, comment: Comment, socialAccount: SocialAccount },
  keyOf: (cmd) => ({
    automation: cmd.automationId,
    comment: cmd.commentId,
    socialAccount: cmd.socialAccountId,
  }),
  decide: ({ automation, comment, socialAccount }, cmd, { now }) => {
    const rule = automation.state;
    if (rule._tag !== "Live" || rule.paused || rule.workspaceId !== cmd.workspaceId) return [];
    const trigger = cmd.trigger ?? "comment";
    if (!triggersOf(rule).includes(trigger)) return [];
    if (!covers(rule.scope, cmd.postId, cmd.socialAccountId, cmd.platformPostId ?? null)) return [];
    if (DateTime.toEpochMillis(cmd.writtenAt) < DateTime.toEpochMillis(rule.answersFrom)) return [];
    const platform = socialAccount.state.platform;
    if (
      socialAccount.state.status !== "followed" ||
      platform === null ||
      !automationAllowed(platform)
    )
      return [];
    if (trigger === "live_comment" && platform !== "instagram") return [];
    if (rule.comments.includes(cmd.commentId)) return [];

    const skip = (reason: AutomationSkipped["reason"]) => [
      automation.record(AutomationSkipped.make({ commentId: cmd.commentId, reason })),
    ];

    if (
      answered(comment.state) ||
      blocking(comment.state) !== undefined ||
      privateAnswered(comment.state)
    ) {
      return skip("answered");
    }

    if (audienceOf(rule) === "followers_only") {
      if (platform !== "instagram") return [];
      if (cmd.isFollower !== true) {
        return skip("notFollower");
      }
    }

    if (cmd.authorKey !== null) {
      const authorKey = cmd.authorKey;
      const repeatSkip = Match.valueTags(repeatPolicyOf(rule), {
        Once: () =>
          rule.people.includes(authorKey) || rule.lastAnsweredAt?.[authorKey] !== undefined
            ? ("samePerson" as const)
            : undefined,
        Cooldown: (repeat) => {
          const previous = rule.lastAnsweredAt?.[authorKey];
          return previous !== undefined &&
            DateTime.toEpochMillis(now) - DateTime.toEpochMillis(previous) <
              repeat.hours * 3_600_000
            ? ("cooldown" as const)
            : undefined;
        },
        Always: () => undefined,
      });
      if (repeatSkip !== undefined) return skip(repeatSkip);
    }

    const day = DateTime.formatIsoDateUtc(now);
    if (repliesOn(rule, day) >= maxRepliesPerDay) return skip("dailyLimit");
    const onSocialAccount = socialAccountRepliesOn(socialAccount.state, day);
    if (onSocialAccount >= maxSocialAccountRepliesPerDay) return skip("socialAccountLimit");

    const dm = dmOf(rule);
    const commentReply = commentReplyOf(rule);
    const policy = publicReplyPolicyOf(rule);
    const publicText =
      commentReply !== null && policy !== "never"
        ? pickVariation(commentReply.variations, cmd.commentId)
        : undefined;

    // Optional side-effect actions executed atomically alongside the answer.
    const sideEffects = () => {
      const configured = actionsOf(rule);
      const events: Array<
        ReturnType<typeof comment.record<CommentReactionRequested | ModerationRequested>>
      > = [];
      for (const action of configured) {
        if (action === "like" && likeCommentAllowed(platform)) {
          const currentReaction =
            comment.state._tag === "Known" ? comment.state.reaction : undefined;
          const alreadyLiked =
            currentReaction !== undefined &&
            currentReaction.action === "like" &&
            (currentReaction.status._tag === "Pending" || currentReaction.status._tag === "Done");
          if (!alreadyLiked) {
            events.push(
              comment.record(
                CommentReactionRequested.make({
                  action: "like",
                  workspaceId: cmd.workspaceId,
                  socialAccountId: cmd.socialAccountId,
                  threadId: cmd.threadId,
                }),
              ),
            );
          }
        }
        if (action === "hide" && moderationAllowed(platform, "hide")) {
          const currentMod = comment.state._tag === "Known" ? comment.state.moderation : undefined;
          const alreadyHidden =
            currentMod !== undefined &&
            currentMod.action === "hide" &&
            (currentMod.status._tag === "Pending" || currentMod.status._tag === "Done");
          if (!alreadyHidden) {
            events.push(
              comment.record(
                ModerationRequested.make({
                  action: "hide",
                  workspaceId: cmd.workspaceId,
                  socialAccountId: cmd.socialAccountId,
                  threadId: cmd.threadId,
                }),
              ),
            );
          }
        }
      }
      return events;
    };

    if (dm !== null) {
      if (!privateRepliesAllowed(platform)) return [];
      if (
        DateTime.toEpochMillis(DateTime.addDuration(cmd.writtenAt, privateReplyWindow)) <=
        DateTime.toEpochMillis(now)
      ) {
        return skip("windowClosed");
      }

      const dmReplyId = privateReplyIdOf(
        cmd.commentId,
        comment.state._tag === "Known" ? comment.state.privateReplies.length + 1 : 1,
      );
      const dmPayload = dmRichPayloadOf(dm);
      const privateWritten = PrivateReplyWritten.make({
        replyId: dmReplyId,
        workspaceId: cmd.workspaceId,
        socialAccountId: cmd.socialAccountId,
        threadId: cmd.threadId,
        text: dm.message,
        authorId: rule.startedBy,
        automationId: automation.id,
        ...(policy === "after_dm" && publicText !== undefined
          ? { followUpReplyText: publicText }
          : {}),
        ...(dmPayload === undefined ? {} : { dmPayload }),
      });

      if (policy === "always" && publicText !== undefined) {
        const publicReplyId = replyIdOf(
          cmd.commentId,
          comment.state._tag === "Known" ? comment.state.replies.length + 1 : 1,
        );
        return [
          comment.record(privateWritten),
          comment.record(
            ReplyWritten.make({
              replyId: publicReplyId,
              workspaceId: cmd.workspaceId,
              socialAccountId: cmd.socialAccountId,
              threadId: cmd.threadId,
              text: publicText,
              authorId: rule.startedBy,
              automationId: automation.id,
            }),
          ),
          ...sideEffects(),
          automation.record(
            AutomationTriggered.make({
              commentId: cmd.commentId,
              replyId: dmReplyId,
              dmReplyId,
              publicReplyId,
              authorKey: cmd.authorKey,
              day,
              repliesToday: repliesOn(rule, day) + 1,
            }),
          ),
          socialAccount.record(
            SocialAccountReplied.make({ day, repliesToday: onSocialAccount + 1 }),
          ),
        ];
      }

      return [
        comment.record(privateWritten),
        ...sideEffects(),
        automation.record(
          AutomationTriggered.make({
            commentId: cmd.commentId,
            replyId: dmReplyId,
            dmReplyId,
            authorKey: cmd.authorKey,
            day,
            repliesToday: repliesOn(rule, day) + 1,
          }),
        ),
        socialAccount.record(SocialAccountReplied.make({ day, repliesToday: onSocialAccount + 1 })),
      ];
    }

    if (publicText === undefined) return [];
    const replyId = replyIdOf(
      cmd.commentId,
      comment.state._tag === "Known" ? comment.state.replies.length + 1 : 1,
    );
    return [
      comment.record(
        ReplyWritten.make({
          replyId,
          workspaceId: cmd.workspaceId,
          socialAccountId: cmd.socialAccountId,
          threadId: cmd.threadId,
          text: publicText,
          authorId: rule.startedBy,
          automationId: automation.id,
        }),
      ),
      ...sideEffects(),
      automation.record(
        AutomationTriggered.make({
          commentId: cmd.commentId,
          replyId,
          authorKey: cmd.authorKey,
          day,
          repliesToday: repliesOn(rule, day) + 1,
        }),
      ),
      socialAccount.record(SocialAccountReplied.make({ day, repliesToday: onSocialAccount + 1 })),
    ];
  },
}) {}
