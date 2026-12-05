import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { MessageId } from "../Conversation/Message.id.ts";
import { MessageWritten } from "../Conversation/SendMessage.command.ts";
import { SocialAccountReplied } from "../SocialAccount/SocialAccountReplied.event.ts";
import { AutomationId } from "./Automation.id.ts";

/** Incoming DM-channel trigger source (`dm`, `story_reply`, or `story_mention`). */
export const DmTriggerKind = Schema.Literals(["dm", "story_reply", "story_mention"]);
export type DmTriggerKind = typeof DmTriggerKind.Type;

/**
 * An automation answered an incoming direct message (`alsoMatchInDms: true`)
 * or Instagram Story trigger (`story_reply`, `story_mention`):
 * the response DM is written on the conversation and counted against daily caps.
 * `dmKey` is `<conversationId>/<platformMessageId>`, `authorKey` is a non-PII digest.
 */
export class AutomationDmTriggered extends Domain.Event("AutomationDmTriggered", {
  dmKey: Schema.String,
  conversationId: ConversationId,
  messageId: MessageId,
  authorKey: Schema.NullOr(Schema.String),
  day: Schema.String,
  repliesToday: Schema.Int,
}) {}

/**
 * Answer an incoming direct message that matched an automation with
 * `alsoMatchInDms: true`, atomically across the automation, conversation, and
 * social account. Sent by `DmTriggering` with a deterministic command id.
 */
export class AnswerDirectMessage extends Domain.Command(
  "AnswerDirectMessage",
  {
    input: {
      automationId: AutomationId,
      conversationId: ConversationId,
      platformMessageId: Schema.String,
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      sentAt: Schema.DateTimeUtc,
      authorKey: Schema.NullOr(Schema.String),
      isFollower: Schema.NullOr(Schema.Boolean).pipe(Schema.optionalKey),
      trigger: Schema.optionalKey(DmTriggerKind),
    },
    events: [MessageWritten, AutomationDmTriggered, SocialAccountReplied],
  },
  {
    description:
      "Answers an incoming direct message that matched an automation with alsoMatchInDms enabled.",
  },
) {}
