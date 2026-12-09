import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Answering } from "./Automation/Answering.decision.ts";
import { AnsweringDm } from "./Automation/AnsweringDm.decision.ts";
import { Automation } from "./Automation/Automation.aggregate.ts";
import { Automations, AutomationsLive } from "./Automation/Automations.query.ts";
import { Details, DetailsLive } from "./Automation/Details.view.ts";
import { DmTriggering, DmTriggeringLive } from "./Automation/DmTriggering.policy.ts";
import { DropAutomation } from "./Automation/DropAutomation.rewrite.ts";
import { Ending } from "./Automation/Ending.decision.ts";
import { MatchDelivery, MatchDeliveryLive } from "./Automation/MatchDelivery.projection.ts";
import { Matches, MatchesLive } from "./Automation/Matches.query.ts";
import { Matching, MatchingLive } from "./Automation/Matching.projection.ts";
import { Misses, MissesLive } from "./Automation/Misses.query.ts";
import { PublicFollowUp, PublicFollowUpLive } from "./Automation/PublicFollowUp.policy.ts";
import { Starting } from "./Automation/Starting.decision.ts";
import { Stopping } from "./Automation/Stopping.decision.ts";
import { RuleTelling, RuleTellingLive } from "./Automation/Telling.policy.ts";
import { Triggering, TriggeringLive } from "./Automation/Triggering.policy.ts";
import { Comment } from "./Comment/Comment.aggregate.ts";
import { CommentPin, CommentPinLive } from "./Comment/CommentPin.policy.ts";
import { CommentReaction, CommentReactionLive } from "./Comment/CommentReaction.policy.ts";
import { Comments, CommentsLive } from "./Comment/Comments.query.ts";
import { Delivery, DeliveryLive } from "./Comment/Delivery.saga.ts";
import { Dispatch, DispatchLive } from "./Comment/Dispatch.policy.ts";
import { DropComment } from "./Comment/DropComment.rewrite.ts";
import { Handling, HandlingLive } from "./Comment/Handling.view.ts";
import { Marking, MarkingLive } from "./Comment/Marking.projection.ts";
import { Moderation, ModerationLive } from "./Comment/Moderation.policy.ts";
import { Outgoing } from "./Comment/Outgoing.view.ts";
import { PrivateDelivery, PrivateDeliveryLive } from "./Comment/PrivateDelivery.saga.ts";
import { PrivateDispatch, PrivateDispatchLive } from "./Comment/PrivateDispatch.policy.ts";
import { PrivateReplies, PrivateRepliesLive } from "./Comment/PrivateReplies.view.ts";
import { Refund, RefundLive } from "./Comment/Refund.policy.ts";
import { ReplyTelling, ReplyTellingLive } from "./Comment/Telling.policy.ts";
import { Conversation } from "./Conversation/Conversation.aggregate.ts";
import {
  ConversationRemoval,
  ConversationRemovalLive,
} from "./Conversation/ConversationRemoval.policy.ts";
import {
  ConversationRetention,
  ConversationRetentionLive,
} from "./Conversation/ConversationRetention.policy.ts";
import { Conversations, ConversationsLive } from "./Conversation/Conversations.query.ts";
import { DropConversation } from "./Conversation/DropConversation.rewrite.ts";
import { Enlisting, EnlistingLive } from "./Conversation/Enlisting.policy.ts";
import { MessageDelivery, MessageDeliveryLive } from "./Conversation/MessageDelivery.saga.ts";
import { MessageDispatch, MessageDispatchLive } from "./Conversation/MessageDispatch.policy.ts";
import { MessageOutgoing } from "./Conversation/MessageOutgoing.view.ts";
import { MessageRefund, MessageRefundLive } from "./Conversation/MessageRefund.policy.ts";
import { Messages, MessagesLive } from "./Conversation/Messages.query.ts";
import { Outbox, OutboxLive } from "./Conversation/Outbox.view.ts";
import { Reading, ReadingLive } from "./Conversation/Reading.projection.ts";
import { MessageTelling, MessageTellingLive } from "./Conversation/Telling.policy.ts";
import { UnreadCount, UnreadCountLive } from "./Conversation/UnreadCount.query.ts";
import { DropReview } from "./Review/DropReview.rewrite.ts";
import { Review } from "./Review/Review.aggregate.ts";
import { ReviewCheck, ReviewCheckLive } from "./Review/ReviewCheck.saga.ts";
import { ReviewDelivery, ReviewDeliveryLive } from "./Review/ReviewDelivery.saga.ts";
import { ReviewDispatch, ReviewDispatchLive } from "./Review/ReviewDispatch.policy.ts";
import { ReviewDoubts, ReviewDoubtsLive } from "./Review/ReviewDoubts.projection.ts";
import { ReviewOutgoing } from "./Review/ReviewOutgoing.view.ts";
import { ReviewRetention, ReviewRetentionLive } from "./Review/ReviewRetention.policy.ts";
import { Reviews, ReviewsLive } from "./Review/Reviews.query.ts";
import { ReviewTelling, ReviewTellingLive } from "./Review/Telling.policy.ts";
import { Withdrawal, WithdrawalLive } from "./Review/Withdrawal.policy.ts";
import { Abilities, AbilitiesLive } from "./SocialAccount/Abilities.query.ts";
import { Departure, DepartureLive } from "./SocialAccount/Departure.policy.ts";
import { DropSocialAccount } from "./SocialAccount/DropSocialAccount.rewrite.ts";
import { DueMailboxes, DueMailboxesLive } from "./SocialAccount/DueMailboxes.query.ts";
import {
  MailboxSchedule,
  MailboxScheduleLive,
} from "./SocialAccount/MailboxSchedule.projection.ts";
import { Messaging, MessagingLive } from "./SocialAccount/Messaging.view.ts";
import { Silencing, SilencingLive } from "./SocialAccount/Silencing.policy.ts";
import { SocialAccount } from "./SocialAccount/SocialAccount.aggregate.ts";
import { Switch } from "./SocialAccount/Switch.view.ts";
import { Switching } from "./SocialAccount/Switching.decision.ts";
import { SwitchTelling, SwitchTellingLive } from "./SocialAccount/Telling.policy.ts";
import { Deadlines, DeadlinesLive } from "./Thread/Deadlines.policy.ts";
import { DropThread } from "./Thread/DropThread.rewrite.ts";
import { Due, DueLive } from "./Thread/Due.query.ts";
import { Following } from "./Thread/Following.decision.ts";
import { Forgetting, ForgettingLive } from "./Thread/Forgetting.policy.ts";
import { Kept, KeptLive } from "./Thread/Kept.query.ts";
import { PostCommentDelivery, PostCommentDeliveryLive } from "./Thread/PostCommentDelivery.saga.ts";
import {
  PostCommentDispatch,
  PostCommentDispatchLive,
} from "./Thread/PostCommentDispatch.policy.ts";
import { PostCommentRefund, PostCommentRefundLive } from "./Thread/PostCommentRefund.policy.ts";
import { PostReaction, PostReactionLive } from "./Thread/PostReaction.policy.ts";
import { Removal, RemovalLive } from "./Thread/Removal.policy.ts";
import { Schedule, ScheduleLive } from "./Thread/Schedule.projection.ts";
import { Telling, TellingLive } from "./Thread/Telling.policy.ts";
import { Thread } from "./Thread/Thread.aggregate.ts";
import { ThreadHandling, ThreadHandlingLive } from "./Thread/ThreadHandling.view.ts";
import { ThreadOutgoing } from "./Thread/ThreadOutgoing.view.ts";
import { ThreadRefresh, ThreadRefreshLive } from "./Thread/ThreadRefresh.policy.ts";
import { Threads, ThreadsLive } from "./Thread/Threads.query.ts";
import { Applications, ApplicationsLive } from "./Workspace/Applications.view.ts";
import { Consents } from "./Workspace/Consents.view.ts";
import { Erasing, ErasingLive } from "./Workspace/Erasing.policy.ts";
import { Erasure, ErasureLive } from "./Workspace/Erasure.saga.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";

/**
 * Peal's inbox: the comments under the posts Peal published, read from
 * each platform on a schedule, and what the workspace does with them:
 * replies sent once, comments archived, automations that answer by
 * themselves, private replies to a comment's author; the reviews of
 * business locations, answered in person; and the direct messages of the
 * social accounts whose messages a member turned on, answered once each.
 * What the platforms gave is kept in the comments', reviews' and
 * conversations' stores, never in the event log; what Peal decides is an
 * event.
 */
export class Inbox extends Domain.Model(
  "Inbox",
  {
    aggregates: [Thread, Comment, Automation, SocialAccount, Workspace, Review, Conversation],
    decisions: [Following, Starting, Stopping, Ending, Answering, AnsweringDm, Switching],
    views: [
      Handling,
      Outgoing,
      ThreadHandling,
      ThreadOutgoing,
      Details,
      ReviewOutgoing,
      PrivateReplies,
      Switch,
      Messaging,
      Consents,
      Applications,
      MessageOutgoing,
      Outbox,
    ],
    policies: [
      Telling,
      ReplyTelling,
      ReviewTelling,
      MessageTelling,
      SwitchTelling,
      RuleTelling,
      Deadlines,
      Forgetting,
      Removal,
      Dispatch,
      Refund,
      PostCommentDispatch,
      PostCommentRefund,
      Triggering,
      DmTriggering,
      PublicFollowUp,
      Departure,
      Erasing,
      ReviewDispatch,
      ReviewRetention,
      PrivateDispatch,
      Silencing,
      MessageDispatch,
      MessageRefund,
      ConversationRetention,
      ConversationRemoval,
      Enlisting,
      Moderation,
      CommentReaction,
      CommentPin,
      PostReaction,
      ThreadRefresh,
      Withdrawal,
    ],
    projections: [
      Schedule,
      Marking,
      Matching,
      MatchDelivery,
      ReviewDoubts,
      MailboxSchedule,
      Reading,
    ],
    sagas: [
      Delivery,
      PostCommentDelivery,
      Erasure,
      ReviewDelivery,
      ReviewCheck,
      PrivateDelivery,
      MessageDelivery,
    ],
    queries: [
      Due,
      DueMailboxes,
      Kept,
      Threads,
      Comments,
      Matches,
      Misses,
      Conversations,
      Messages,
      UnreadCount,
      Automations,
      Reviews,
      Abilities,
    ],
    rewrites: [
      DropComment,
      DropThread,
      DropSocialAccount,
      DropAutomation,
      DropReview,
      DropConversation,
    ],
  },
  {
    description:
      "Comments under the posts Peal published and direct messages, and what the workspace does with them: replies and messages sent once, archived comments, and automations that answer by themselves.",
  },
) {}

/**
 * The policies, sagas, projections, queries and who may read each guarded
 * view. They require the `Gate` and `Allowance` external systems and the
 * `CommentStore`, `ReviewStore`, `ConversationStore`, `ThreadIndex`,
 * `MailboxIndex`, `MatchIndex` and `Members` ports.
 */
export const InboxHandlers = Layer.mergeAll(
  TellingLive,
  ReplyTellingLive,
  ReviewTellingLive,
  MessageTellingLive,
  SwitchTellingLive,
  RuleTellingLive,
  HandlingLive,
  ThreadHandlingLive,
  DetailsLive,
  PrivateRepliesLive,
  MessagingLive,
  ApplicationsLive,
  OutboxLive,
  DeadlinesLive,
  ForgettingLive,
  RemovalLive,
  DispatchLive,
  RefundLive,
  PostCommentDispatchLive,
  PostCommentRefundLive,
  TriggeringLive,
  DmTriggeringLive,
  PublicFollowUpLive,
  DepartureLive,
  ErasingLive,
  ReviewDispatchLive,
  ReviewRetentionLive,
  PrivateDispatchLive,
  SilencingLive,
  MessageDispatchLive,
  MessageRefundLive,
  ConversationRetentionLive,
  ConversationRemovalLive,
  EnlistingLive,
  ScheduleLive,
  MarkingLive,
  MatchingLive,
  MatchDeliveryLive,
  ReviewDoubtsLive,
  MailboxScheduleLive,
  ReadingLive,
  DueLive,
  DueMailboxesLive,
  KeptLive,
  ThreadsLive,
  CommentsLive,
  MatchesLive,
  MissesLive,
  ConversationsLive,
  MessagesLive,
  UnreadCountLive,
  DeliveryLive,
  PostCommentDeliveryLive,
  ErasureLive,
  ReviewDeliveryLive,
  ReviewCheckLive,
  PrivateDeliveryLive,
  MessageDeliveryLive,
  ModerationLive,
  CommentReactionLive,
  CommentPinLive,
  PostReactionLive,
  ThreadRefreshLive,
  WithdrawalLive,
  AutomationsLive,
  ReviewsLive,
  AbilitiesLive,
);
