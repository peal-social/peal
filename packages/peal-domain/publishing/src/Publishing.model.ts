import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { ApprovalHistory, ApprovalHistoryLive } from "./Approval/ApprovalHistory.view.ts";
import { Approvals, ApprovalsLive } from "./Approval/Approvals.view.ts";
import { DropSettings } from "./Approval/DropSettings.rewrite.ts";
import { Settings } from "./Approval/Settings.aggregate.ts";
import { Changes, ChangesLive } from "./Change/Changes.policy.ts";
import { ChangeTarget, ChangeTargetLive } from "./Change/ChangeTarget.saga.ts";
import { Editing } from "./Change/Editing.decision.ts";
import { PostChanges, PostChangesLive } from "./Change/PostChanges.view.ts";
import { DefaultOptions, DefaultOptionsLive } from "./Defaults/DefaultOptions.view.ts";
import { Defaults } from "./Defaults/Defaults.aggregate.ts";
import { DropDefaults } from "./Defaults/DropDefaults.rewrite.ts";
import { Fingerprints } from "./Duplicates/Fingerprints.aggregate.ts";
import { ForgetFingerprints } from "./Duplicates/ForgetFingerprints.rewrite.ts";
import { Erasing, ErasingLive } from "./Erasure/Erasing.policy.ts";
import { Erasure } from "./Erasure/Erasure.aggregate.ts";
import { ErasureStatus } from "./Erasure/ErasureStatus.view.ts";
import { FollowUpDays } from "./Erasure/FollowUpDays.view.ts";
import { Holdings } from "./Erasure/Holdings.view.ts";
import { PostTraces } from "./Erasure/PostTraces.view.ts";
import { WorkspaceErasure, WorkspaceErasureLive } from "./Erasure/WorkspaceErasure.saga.ts";
import { ClaimingItem } from "./Feeds/ClaimingItem.decision.ts";
import { DropFeed } from "./Feeds/DropFeed.rewrite.ts";
import { DropFollows } from "./Feeds/DropFollows.rewrite.ts";
import { DropItem } from "./Feeds/DropItem.rewrite.ts";
import { Feed } from "./Feeds/Feed.aggregate.ts";
import { FeedCard, FeedCardLive } from "./Feeds/FeedCard.view.ts";
import { FeedItemKeys } from "./Feeds/FeedItemKeys.view.ts";
import { FeedItems, FeedItemsLive } from "./Feeds/FeedItems.view.ts";
import { FeedStopping, FeedStoppingLive } from "./Feeds/FeedStopping.policy.ts";
import { FeedTiming, FeedTimingLive } from "./Feeds/FeedTiming.policy.ts";
import { Fetching, FetchingLive } from "./Feeds/Fetching.policy.ts";
import { Follows } from "./Feeds/Follows.aggregate.ts";
import { Item } from "./Feeds/Item.aggregate.ts";
import { Making, MakingLive } from "./Feeds/Making.policy.ts";
import { MovingFeed } from "./Feeds/MovingFeed.decision.ts";
import { PreviewFeed, PreviewFeedLive } from "./Feeds/PreviewFeed.query.ts";
import { ResumingFeed } from "./Feeds/ResumingFeed.decision.ts";
import { StartingFeed } from "./Feeds/StartingFeed.decision.ts";
import { ChangingFollowUpRule } from "./FollowUps/ChangingFollowUpRule.decision.ts";
import { Completion, CompletionLive } from "./FollowUps/Completion.policy.ts";
import { DropFollowed } from "./FollowUps/DropFollowed.rewrite.ts";
import { DropFollowUp } from "./FollowUps/DropFollowUp.rewrite.ts";
import { DropFollowUpRule } from "./FollowUps/DropFollowUpRule.rewrite.ts";
import { DropRuleCount } from "./FollowUps/DropRuleCount.rewrite.ts";
import { Followed } from "./FollowUps/Followed.aggregate.ts";
import { FollowUp } from "./FollowUps/FollowUp.aggregate.ts";
import { FollowUpArming, FollowUpArmingLive } from "./FollowUps/FollowUpArming.policy.ts";
import { FollowUpDetails, FollowUpDetailsLive } from "./FollowUps/FollowUpDetails.view.ts";
import { FollowUpEnding, FollowUpEndingLive } from "./FollowUps/FollowUpEnding.policy.ts";
import { FollowUpRule } from "./FollowUps/FollowUpRule.aggregate.ts";
import { FollowUpTidying, FollowUpTidyingLive } from "./FollowUps/FollowUpTidying.policy.ts";
import { FollowUpTiming, FollowUpTimingLive } from "./FollowUps/FollowUpTiming.policy.ts";
import {
  FollowUpTriggering,
  FollowUpTriggeringLive,
} from "./FollowUps/FollowUpTriggering.policy.ts";
import { ForgetFollowUpCount } from "./FollowUps/ForgetFollowUpCount.rewrite.ts";
import { RuleArming, RuleArmingLive } from "./FollowUps/RuleArming.policy.ts";
import { RuleCount } from "./FollowUps/RuleCount.aggregate.ts";
import { RuleDetails, RuleDetailsLive } from "./FollowUps/RuleDetails.view.ts";
import { RuleFollowUps, RuleFollowUpsLive } from "./FollowUps/RuleFollowUps.view.ts";
import { RuleOutgoing } from "./FollowUps/RuleOutgoing.view.ts";
import { RuleReach, RuleReachLive } from "./FollowUps/RuleReach.query.ts";
import { SendFollowUp, SendFollowUpLive } from "./FollowUps/SendFollowUp.saga.ts";
import { SocialAccountDay } from "./FollowUps/SocialAccountDay.aggregate.ts";
import { StartingFollowUpCall } from "./FollowUps/StartingFollowUpCall.decision.ts";
import { StartingFollowUpRule } from "./FollowUps/StartingFollowUpRule.decision.ts";
import { CheckImport, CheckImportLive } from "./Import/CheckImport.query.ts";
import { DropImport } from "./Import/DropImport.rewrite.ts";
import { Import } from "./Import/Import.aggregate.ts";
import { Importing, ImportingLive } from "./Import/Importing.policy.ts";
import { ImportProgress, ImportProgressLive } from "./Import/ImportProgress.view.ts";
import { Lookup, LookupLive } from "./Lookup/Lookup.query.ts";
import { Announcing, AnnouncingLive } from "./Post/Announcing.policy.ts";
import { Copying } from "./Post/Copying.decision.ts";
import { Creating } from "./Post/Creating.decision.ts";
import { Details, DetailsLive } from "./Post/Details.view.ts";
import { DropPost } from "./Post/DropPost.rewrite.ts";
import { Due, DueLive } from "./Post/Due.query.ts";
import { Holding, HoldingLive } from "./Post/Holding.policy.ts";
import { List, ListLive } from "./Post/List.query.ts";
import { Maker, MakerLive } from "./Post/Maker.view.ts";
import { Noticing, NoticingLive } from "./Post/Noticing.policy.ts";
import { Outgoing } from "./Post/Outgoing.view.ts";
import { Post } from "./Post/Post.aggregate.ts";
import { PostAttempts, PostAttemptsLive } from "./Post/PostAttempts.view.ts";
import { PostLedger, PostLedgerLive } from "./Post/PostLedger.projection.ts";
import { PostSnapshot, PostSnapshotLive } from "./Post/PostSnapshot.query.ts";
import { Release, ReleaseLive } from "./Post/Release.policy.ts";
import { Revising } from "./Post/Revising.decision.ts";
import { Scheduling } from "./Post/Scheduling.decision.ts";
import { Sending } from "./Post/Sending.decision.ts";
import { Telling, TellingLive } from "./Post/Telling.policy.ts";
import { Timing, TimingLive } from "./Post/Timing.policy.ts";
import { Validation, ValidationLive } from "./Post/Validation.query.ts";
import { Watchers, WatchersLive } from "./Post/Watchers.policy.ts";
import { ChangingQueue } from "./Queue/ChangingQueue.decision.ts";
import { CreatingQueue } from "./Queue/CreatingQueue.decision.ts";
import { DropQueue } from "./Queue/DropQueue.rewrite.ts";
import { Moving } from "./Queue/Moving.decision.ts";
import { PuttingBack } from "./Queue/PuttingBack.decision.ts";
import { Queue } from "./Queue/Queue.aggregate.ts";
import { Reshuffling, ReshufflingLive } from "./Queue/Reshuffling.policy.ts";
import { QueueTidying, QueueTidyingLive } from "./Queue/Tidying.policy.ts";
import { Timetable, TimetableLive } from "./Queue/Timetable.view.ts";
import { DropRecyclingRule } from "./Recycling/DropRecyclingRule.rewrite.ts";
import { DropRecyclingRules } from "./Recycling/DropRecyclingRules.rewrite.ts";
import { DropRepeated } from "./Recycling/DropRepeated.rewrite.ts";
import { Recycler, RecyclerLive } from "./Recycling/Recycler.policy.ts";
import { RecyclingCard, RecyclingCardLive } from "./Recycling/RecyclingCard.view.ts";
import { RecyclingEnding, RecyclingEndingLive } from "./Recycling/RecyclingEnding.policy.ts";
import { RecyclingRule } from "./Recycling/RecyclingRule.aggregate.ts";
import { RecyclingRules } from "./Recycling/RecyclingRules.aggregate.ts";
import { RecyclingTidying, RecyclingTidyingLive } from "./Recycling/RecyclingTidying.policy.ts";
import { RecyclingTiming, RecyclingTimingLive } from "./Recycling/RecyclingTiming.policy.ts";
import { Repeated } from "./Recycling/Repeated.aggregate.ts";
import { Resuming } from "./Recycling/Resuming.decision.ts";
import { Starting } from "./Recycling/Starting.decision.ts";
import { TidyingRecycling } from "./Recycling/TidyingRecycling.decision.ts";
import { Commenting } from "./Review/Commenting.decision.ts";
import { Discussion, DiscussionLive } from "./Review/Discussion.view.ts";
import { DropLink } from "./Review/DropLink.rewrite.ts";
import { DropPostLinks } from "./Review/DropPostLinks.rewrite.ts";
import { DropThread } from "./Review/DropThread.rewrite.ts";
import { Expiry, ExpiryLive } from "./Review/Expiry.policy.ts";
import { Link } from "./Review/Link.aggregate.ts";
import { LinkPage, LinkPageLive } from "./Review/LinkPage.view.ts";
import { MakingLink } from "./Review/MakingLink.decision.ts";
import { PostLinkList, PostLinkListLive } from "./Review/PostLinkList.view.ts";
import { PostLinks } from "./Review/PostLinks.aggregate.ts";
import { PostThreads } from "./Review/PostThreads.view.ts";
import { ReviewTelling, ReviewTellingLive } from "./Review/ReviewTelling.policy.ts";
import { ReviewThreads, ReviewThreadsLive } from "./Review/ReviewThreads.view.ts";
import { Thread } from "./Review/Thread.aggregate.ts";
import { Visit, VisitLive } from "./Review/Visit.query.ts";
import { VisitorCommenting } from "./Review/VisitorCommenting.decision.ts";
import { VisitorDeciding } from "./Review/VisitorDeciding.decision.ts";
import { VisitorWindow } from "./Review/VisitorWindow.aggregate.ts";
import { Abilities, AbilitiesLive } from "./Rules/Abilities.query.ts";
import { DropName } from "./Saved/DropName.rewrite.ts";
import { DropSaved } from "./Saved/DropSaved.rewrite.ts";
import { Name } from "./Saved/Name.aggregate.ts";
import { Saved } from "./Saved/Saved.aggregate.ts";
import { Shelf, ShelfLive } from "./Saved/Shelf.view.ts";
import { Dispatch, DispatchLive } from "./Send/Dispatch.policy.ts";
import { SendTarget, SendTargetLive } from "./Send/SendTarget.saga.ts";
import { ChangingSocialAccountSet } from "./Set/ChangingSocialAccountSet.decision.ts";
import { CreatingSocialAccountSet } from "./Set/CreatingSocialAccountSet.decision.ts";
import { DropSocialAccountSet } from "./Set/DropSocialAccountSet.rewrite.ts";
import { SetCard, SetCardLive } from "./Set/SetCard.view.ts";
import { SocialAccountSet } from "./Set/SocialAccountSet.aggregate.ts";
import { SocialAccountSetTidying, SocialAccountSetTidyingLive } from "./Set/Tidying.policy.ts";
import { ChangingSignature } from "./Signature/ChangingSignature.decision.ts";
import { CreatingSignature } from "./Signature/CreatingSignature.decision.ts";
import { DropSignature } from "./Signature/DropSignature.rewrite.ts";
import { Signature } from "./Signature/Signature.aggregate.ts";
import { SignatureCard, SignatureCardLive } from "./Signature/SignatureCard.view.ts";
import { SignatureTidying, SignatureTidyingLive } from "./Signature/Tidying.policy.ts";
import { ChangingTag } from "./Tag/ChangingTag.decision.ts";
import { CreatingTag } from "./Tag/CreatingTag.decision.ts";
import { DropPostTags } from "./Tag/DropPostTags.rewrite.ts";
import { DropTag } from "./Tag/DropTag.rewrite.ts";
import { PostTagList, PostTagListLive } from "./Tag/PostTagList.view.ts";
import { PostTags } from "./Tag/PostTags.aggregate.ts";
import { Tag } from "./Tag/Tag.aggregate.ts";
import { TagCard, TagCardLive } from "./Tag/TagCard.view.ts";
import { Tagging } from "./Tag/Tagging.decision.ts";
import { TagTidying, TagTidyingLive } from "./Tag/Tidying.policy.ts";

/**
 * Peal's publishing: posts and their targets on each connected social account,
 * the time each goes out at, the approvals a workspace asks for, the calls
 * to the platforms that send each post once, and what a workspace saves to
 * write and file its posts.
 */
export class Publishing extends Domain.Model(
  "Publishing",
  {
    aggregates: [
      Post,
      FollowUpRule,
      Followed,
      RuleCount,
      FollowUp,
      SocialAccountDay,
      Feed,
      Follows,
      Item,
      RecyclingRule,
      Repeated,
      RecyclingRules,
      Settings,
      Queue,
      Name,
      Saved,
      Fingerprints,
      Tag,
      PostTags,
      Signature,
      SocialAccountSet,
      Defaults,
      Link,
      PostLinks,
      Thread,
      VisitorWindow,
      Erasure,
      Import,
    ],
    decisions: [
      Creating,
      Moving,
      PuttingBack,
      ClaimingItem,
      Scheduling,
      Revising,
      Copying,
      StartingFollowUpRule,
      ChangingFollowUpRule,
      StartingFollowUpCall,
      StartingFeed,
      MovingFeed,
      ResumingFeed,
      Starting,
      Resuming,
      TidyingRecycling,
      Sending,
      Editing,
      CreatingQueue,
      ChangingQueue,
      CreatingTag,
      ChangingTag,
      Tagging,
      CreatingSignature,
      ChangingSignature,
      CreatingSocialAccountSet,
      ChangingSocialAccountSet,
      MakingLink,
      Commenting,
      VisitorCommenting,
      VisitorDeciding,
    ],
    views: [
      ErasureStatus,
      PostThreads,
      Holdings,
      PostTraces,
      FollowUpDays,
      FeedItemKeys,
      Details,
      PostAttempts,
      PostChanges,
      PostLinkList,
      RuleDetails,
      FollowUpDetails,
      RuleOutgoing,
      FeedCard,
      RecyclingCard,
      Outgoing,
      Approvals,
      Timetable,
      TagCard,
      PostTagList,
      SignatureCard,
      SetCard,
      Shelf,
      DefaultOptions,
      LinkPage,
      Discussion,
      ImportProgress,
      ApprovalHistory,
      ReviewThreads,
      Maker,
      FeedItems,
      RuleFollowUps,
    ],
    policies: [
      Timing,
      FollowUpArming,
      RuleArming,
      FollowUpTiming,
      FollowUpTriggering,
      FollowUpTidying,
      Completion,
      FeedTiming,
      Fetching,
      Making,
      Recycler,
      RecyclingTiming,
      RecyclingTidying,
      Dispatch,
      Release,
      Holding,
      Changes,
      QueueTidying,
      TagTidying,
      SignatureTidying,
      SocialAccountSetTidying,
      Expiry,
      Telling,
      Noticing,
      Watchers,
      Announcing,
      ReviewTelling,
      RecyclingEnding,
      FeedStopping,
      FollowUpEnding,
      Erasing,
      Importing,
      Reshuffling,
    ],
    projections: [PostLedger],
    rewrites: [
      DropPost,
      DropThread,
      DropLink,
      DropPostLinks,
      DropPostTags,
      DropSettings,
      ForgetFingerprints,
      ForgetFollowUpCount,
      DropFeed,
      DropItem,
      DropFollows,
      DropFollowUpRule,
      DropFollowUp,
      DropFollowed,
      DropRuleCount,
      DropRecyclingRule,
      DropRepeated,
      DropRecyclingRules,
      DropQueue,
      DropDefaults,
      DropImport,
      DropTag,
      DropSignature,
      DropSocialAccountSet,
      DropName,
      DropSaved,
    ],
    queries: [
      List,
      Validation,
      Lookup,
      Visit,
      Due,
      PostSnapshot,
      CheckImport,
      Abilities,
      PreviewFeed,
      RuleReach,
    ],
    sagas: [SendTarget, SendFollowUp, ChangeTarget, WorkspaceErasure],
  },
  {
    description:
      "Posts and their targets on each connected account: their time, their approval, and the calls that send each one once; and the queues, tags, signatures and social account sets a workspace saves.",
  },
) {}

/**
 * The policies, the saga and who may read each guarded view. They require
 * the `Platform`, `Allowance`, `Files`, `Directory` and `Lookups` external
 * systems, and the `PostIndex`.
 */
export const PublishingHandlers = Layer.mergeAll(
  DetailsLive,
  MakerLive,
  FeedItemsLive,
  PreviewFeedLive,
  RuleFollowUpsLive,
  RuleReachLive,
  ReshufflingLive,
  AbilitiesLive,
  ApprovalHistoryLive,
  ReviewThreadsLive,
  PostAttemptsLive,
  PostChangesLive,
  PostLinkListLive,
  ValidationLive,
  LookupLive,
  VisitLive,
  CheckImportLive,
  ImportingLive,
  ImportProgressLive,
  RuleDetailsLive,
  FollowUpDetailsLive,
  FollowUpArmingLive,
  RuleArmingLive,
  FollowUpTimingLive,
  FollowUpTriggeringLive,
  FollowUpTidyingLive,
  CompletionLive,
  SendFollowUpLive,
  FeedTimingLive,
  FetchingLive,
  MakingLive,
  FeedCardLive,
  RecyclerLive,
  RecyclingTimingLive,
  RecyclingTidyingLive,
  RecyclingCardLive,
  LinkPageLive,
  DiscussionLive,
  ExpiryLive,
  ApprovalsLive,
  TimingLive,
  DispatchLive,
  ReleaseLive,
  TellingLive,
  NoticingLive,
  WatchersLive,
  AnnouncingLive,
  ReviewTellingLive,
  RecyclingEndingLive,
  FeedStoppingLive,
  FollowUpEndingLive,
  ErasingLive,
  WorkspaceErasureLive,
  SendTargetLive,
  ChangesLive,
  ChangeTargetLive,
  HoldingLive,
  PostLedgerLive,
  ListLive,
  DueLive,
  PostSnapshotLive,
  TimetableLive,
  QueueTidyingLive,
  TagCardLive,
  ShelfLive,
  PostTagListLive,
  TagTidyingLive,
  SignatureCardLive,
  SignatureTidyingLive,
  SetCardLive,
  SocialAccountSetTidyingLive,
  DefaultOptionsLive,
);
