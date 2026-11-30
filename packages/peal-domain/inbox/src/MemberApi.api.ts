import * as Domain from "@alchemy.run/domain";
import { Inbox } from "./Inbox.model.ts";

/**
 * What a workspace's members reach: answering and archiving comments,
 * their automations, replies to reviews, private replies, direct messages
 * and the two switches, and the lists of threads, comments, matches and
 * conversations.
 */
export class MemberApi extends Domain.Api(
  "inbox",
  {
    model: Inbox,
    commands: [
      "ReplyToComment",
      "ConfirmReply",
      "ArchiveComment",
      "OpenComment",
      "StartAutomation",
      "ChangeAutomation",
      "PauseAutomation",
      "ResumeAutomation",
      "StopAutomation",
      "ReplyToReview",
      "ReplyPrivately",
      "ConfirmPrivateReply",
      "TurnOnMessages",
      "TurnOffMessages",
      "AllowApplication",
      "DisallowApplication",
      "SendMessage",
      "ConfirmMessage",
      "MarkConversationRead",
    ],
    views: ["Handling", "Details", "PrivateReplies", "Messaging", "Applications", "Outbox"],
    streams: [],
    queries: ["Threads", "Comments", "Matches", "Conversations", "Messages"],
  },
  {
    description:
      "The comments under a workspace's posts and its direct messages: answer them once each, settle a reply in doubt, archive comments, run automations, and turn messages on.",
  },
) {}
