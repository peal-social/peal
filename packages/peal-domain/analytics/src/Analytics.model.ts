import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { DropPost } from "./Post/DropPost.rewrite.ts";
import { Post } from "./Post/Post.aggregate.ts";
import { PostDeadlines, PostDeadlinesLive } from "./Post/PostDeadlines.policy.ts";
import { PostLedger, PostLedgerLive } from "./Post/PostLedger.projection.ts";
import { PostLikes, PostLikesLive } from "./Post/PostLikes.query.ts";
import { PostRefresh, PostRefreshLive } from "./Post/PostRefresh.policy.ts";
import {
  PostSnapshots,
  PostSnapshotsLive,
  PostTimeline,
  PostTimelineLive,
} from "./Post/PostSnapshots.query.ts";
import { Settling, SettlingLive } from "./Post/Settling.policy.ts";
import { Tracking } from "./Post/Tracking.decision.ts";
import { BestTimes, BestTimesLive } from "./SocialAccount/BestTimes.query.ts";
import { Claim } from "./SocialAccount/Claim.aggregate.ts";
import { Condense, CondenseLive } from "./SocialAccount/Condense.compaction.ts";
import { Departure, DepartureLive } from "./SocialAccount/Departure.policy.ts";
import { DropSocialAccount } from "./SocialAccount/DropSocialAccount.rewrite.ts";
import { Return, ReturnLive } from "./SocialAccount/Return.policy.ts";
import { SocialAccount } from "./SocialAccount/SocialAccount.aggregate.ts";
import {
  SocialAccountDeadlines,
  SocialAccountDeadlinesLive,
} from "./SocialAccount/SocialAccountDeadlines.policy.ts";
import {
  SocialAccountLedger,
  SocialAccountLedgerLive,
} from "./SocialAccount/SocialAccountLedger.projection.ts";
import {
  SocialAccountRefresh,
  SocialAccountRefreshLive,
} from "./SocialAccount/SocialAccountRefresh.policy.ts";
import {
  SocialAccountRemoval,
  SocialAccountRemovalLive,
} from "./SocialAccount/SocialAccountRemoval.policy.ts";
import {
  SocialAccountSnapshots,
  SocialAccountSnapshotsLive,
} from "./SocialAccount/SocialAccountSnapshots.query.ts";
import { SocialAccountTracking } from "./SocialAccount/SocialAccountTracking.decision.ts";
import { Comparison, ComparisonLive } from "./Workspace/Comparison.query.ts";
import { ContentDecay, ContentDecayLive } from "./Workspace/ContentDecay.query.ts";
import { CountedPlatforms, CountedPlatformsLive } from "./Workspace/CountedPlatforms.query.ts";
import { Days, DaysLive } from "./Workspace/Days.query.ts";
import { Delta, DeltaLive } from "./Workspace/Delta.query.ts";
import { Engagement, EngagementLive } from "./Workspace/Engagement.query.ts";
import { Erasure, ErasureLive } from "./Workspace/Erasure.policy.ts";
import { PostingFrequency, PostingFrequencyLive } from "./Workspace/PostingFrequency.query.ts";
import { Posts, PostsLive } from "./Workspace/Posts.query.ts";
import { Summary, SummaryLive } from "./Workspace/Summary.query.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";

/**
 * Peal's analytics: the posts and connected social accounts it tracks after they
 * go live, when each is refreshed next, how each refresh ended, and when
 * tracking ends. What a platform answered (metrics, snapshots, an
 * social account's days) is a fact, kept in the `Snapshots` store, never an
 * event.
 */
export class Analytics extends Domain.Model(
  "Analytics",
  {
    aggregates: [Post, SocialAccount, Claim, Workspace],
    decisions: [Tracking, SocialAccountTracking],
    policies: [
      PostDeadlines,
      PostRefresh,
      Settling,
      SocialAccountDeadlines,
      SocialAccountRefresh,
      Departure,
      Return,
      SocialAccountRemoval,
      Erasure,
    ],
    projections: [PostLedger, SocialAccountLedger],
    queries: [
      PostSnapshots,
      PostTimeline,
      SocialAccountSnapshots,
      Summary,
      Comparison,
      BestTimes,
      Posts,
      Days,
      PostLikes,
      Engagement,
      CountedPlatforms,
      Delta,
      ContentDecay,
      PostingFrequency,
    ],
    rewrites: [DropPost, DropSocialAccount],
    compactions: [Condense],
  },
  {
    description:
      "The posts and social accounts Peal tracks, when each is refreshed, and what each refresh found.",
  },
) {}

/**
 * The policies, projections and queries. They require the `Reader` and
 * `Usage` external systems, the `Snapshots` store and `Counting`.
 */
export const AnalyticsHandlers = Layer.mergeAll(
  PostDeadlinesLive,
  PostRefreshLive,
  SettlingLive,
  CondenseLive,
  SocialAccountDeadlinesLive,
  SocialAccountRefreshLive,
  DepartureLive,
  ReturnLive,
  SocialAccountRemovalLive,
  ErasureLive,
  PostLedgerLive,
  SocialAccountLedgerLive,
  PostSnapshotsLive,
  PostTimelineLive,
  SocialAccountSnapshotsLive,
  SummaryLive,
  ComparisonLive,
  BestTimesLive,
  PostsLive,
  DaysLive,
  EngagementLive,
  CountedPlatformsLive,
  PostLikesLive,
  DeltaLive,
  ContentDecayLive,
  PostingFrequencyLive,
);
