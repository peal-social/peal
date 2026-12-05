import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import { Conversation } from "../Conversation/Conversation.aggregate.ts";
import { messageIdOf } from "../Conversation/Message.id.ts";
import { MessageWritten } from "../Conversation/SendMessage.command.ts";
import { automationAllowed, privateRepliesAllowed, windowOf, windowOpen } from "../Platform.ts";
import {
  SocialAccount,
  maxSocialAccountRepliesPerDay,
  repliesOn as socialAccountRepliesOn,
} from "../SocialAccount/SocialAccount.aggregate.ts";
import { SocialAccountReplied } from "../SocialAccount/SocialAccountReplied.event.ts";
import { dmRichPayloadOf } from "./Actions.ts";
import { AnswerDirectMessage, AutomationDmTriggered } from "./AnswerDirectMessage.command.ts";
import {
  alsoMatchInDmsOf,
  audienceOf,
  Automation,
  dmOf,
  repeatPolicyOf,
  repliesOn,
  triggersOf,
} from "./Automation.aggregate.ts";
import { maxRepliesPerDay } from "./Trigger.ts";

/**
 * Answers an incoming direct message for an automation with `alsoMatchInDms: true`,
 * atomically across the automation, conversation, and social account. Preserves
 * idempotency (one answer per incoming DM), paused/answersFrom bounds, repeat
 * policy, follower gate, daily safety caps, and Meta's 24h response window.
 */
export class AnsweringDm extends Domain.Decision(AnswerDirectMessage, {
  reads: { automation: Automation, conversation: Conversation, socialAccount: SocialAccount },
  keyOf: (cmd) => ({
    automation: cmd.automationId,
    conversation: cmd.conversationId,
    socialAccount: cmd.socialAccountId,
  }),
  decide: ({ automation, conversation, socialAccount }, cmd, { now }) => {
    const rule = automation.state;
    const trigger = cmd.trigger ?? "dm";
    if (rule._tag !== "Live" || rule.paused || rule.workspaceId !== cmd.workspaceId) {
      return [];
    }
    const triggerAllowed =
      trigger === "dm" ? alsoMatchInDmsOf(rule) : triggersOf(rule).includes(trigger);
    if (!triggerAllowed) return [];
    if (DateTime.toEpochMillis(cmd.sentAt) < DateTime.toEpochMillis(rule.answersFrom)) return [];

    const platform = socialAccount.state.platform;
    if (
      socialAccount.state.status !== "followed" ||
      socialAccount.state.messages._tag !== "On" ||
      platform === null ||
      !automationAllowed(platform) ||
      !privateRepliesAllowed(platform)
    ) {
      return [];
    }
    if ((trigger === "story_reply" || trigger === "story_mention") && platform !== "instagram") {
      return [];
    }

    const dm = dmOf(rule);
    if (dm === null) return [];

    const dmKey = `${cmd.conversationId}/${cmd.platformMessageId}`;
    if ((rule.dmMessages ?? []).includes(dmKey)) return [];
    const hasBlockingMessage =
      conversation.state._tag === "Known" &&
      conversation.state.messages.some(
        (m) => m.status._tag === "Pending" || m.status._tag === "Unconfirmed",
      );
    if (hasBlockingMessage) return [];
    if (!windowOpen(windowOf(platform, cmd.sentAt, false), now)) return [];

    if (audienceOf(rule) === "followers_only") {
      if (platform !== "instagram" || cmd.isFollower !== true) return [];
    }

    if (cmd.authorKey !== null) {
      const repeat = repeatPolicyOf(rule);
      switch (repeat._tag) {
        case "Once":
          if (
            rule.people.includes(cmd.authorKey) ||
            rule.lastAnsweredAt?.[cmd.authorKey] !== undefined
          ) {
            return [];
          }
          break;
        case "Cooldown": {
          const previous = rule.lastAnsweredAt?.[cmd.authorKey];
          if (
            previous !== undefined &&
            DateTime.toEpochMillis(now) - DateTime.toEpochMillis(previous) <
              repeat.hours * 3_600_000
          ) {
            return [];
          }
          break;
        }
        case "Always":
          break;
      }
    }

    const day = DateTime.formatIsoDateUtc(now);
    if (repliesOn(rule, day) >= maxRepliesPerDay) return [];
    const onSocialAccount = socialAccountRepliesOn(socialAccount.state, day);
    if (onSocialAccount >= maxSocialAccountRepliesPerDay) return [];

    const messageId = messageIdOf(
      cmd.conversationId,
      conversation.state._tag === "Known" ? conversation.state.messages.length + 1 : 1,
    );
    const dmPayload = dmRichPayloadOf(dm);

    return [
      conversation.record(
        MessageWritten.make({
          messageId,
          workspaceId: cmd.workspaceId,
          socialAccountId: cmd.socialAccountId,
          text: dm.message,
          authorId: rule.startedBy,
          automated: true,
          ...(dmPayload === undefined ? {} : { dmPayload }),
        }),
      ),
      automation.record(
        AutomationDmTriggered.make({
          dmKey,
          conversationId: cmd.conversationId,
          messageId,
          authorKey: cmd.authorKey,
          day,
          repliesToday: repliesOn(rule, day) + 1,
        }),
      ),
      socialAccount.record(SocialAccountReplied.make({ day, repliesToday: onSocialAccount + 1 })),
    ];
  },
}) {}
