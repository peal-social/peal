import * as Domain from "@alchemy.run/domain";
import { Inbox } from "./Inbox.model.ts";

/**
 * What a workspace's members reach: answering, archiving and moderating
 * comments, their automations, reviews (replies, withdrawals, archiving),
 * private replies, direct messages and the two switches, the lists of
 * threads, comments, automations, matches, reviews and conversations, and
 * what each social account can do.
 */
export class MemberApi extends Domain.Api(
  "inbox",
  {
    model: Inbox,
    commands: [
      "ReplyToComment",
      "ConfirmReply",
      "CommentOnPost",
      "ConfirmPostComment",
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
      "SetConversationStatus",
      "AcceptConversation",
      "DeleteConversation",
      "ModerateComment",
      "ReactToComment",
      "ReactToPost",
      "PinComment",
      "ArchiveReview",
      "OpenReview",
      "WithdrawReviewReply",
    ],
    views: [
      "Handling",
      "ThreadHandling",
      "Details",
      "PrivateReplies",
      "Messaging",
      "Applications",
      "Outbox",
    ],
    streams: [],
    queries: [
      "Threads",
      "Comments",
      "Matches",
      "Misses",
      "Conversations",
      "Messages",
      "UnreadCount",
      "Automations",
      "Reviews",
      "Abilities",
    ],
  },
  {
    description:
      "The comments under a workspace's posts and its direct messages: answer them once each, settle a reply in doubt, archive comments, run automations, and turn messages on.",
  },
) {}
