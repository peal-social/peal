import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { SocialAccount } from "./SocialAccount/SocialAccount.aggregate.ts";
import { SocialAccountDeadlines, SocialAccountDeadlinesLive } from "./SocialAccount/SocialAccountDeadlines.policy.ts";
import { SocialAccountLedger, SocialAccountLedgerLive } from "./SocialAccount/SocialAccountLedger.projection.ts";
import { SocialAccountRefresh, SocialAccountRefreshLive } from "./SocialAccount/SocialAccountRefresh.policy.ts";
import { SocialAccountRemoval, SocialAccountRemovalLive } from "./SocialAccount/SocialAccountRemoval.policy.ts";
import { SocialAccountSnapshots, SocialAccountSnapshotsLive } from "./SocialAccount/SocialAccountSnapshots.query.ts";
import { SocialAccountTracking } from "./SocialAccount/SocialAccountTracking.decision.ts";
import { Claim } from "./SocialAccount/Claim.aggregate.ts";
import { Condense, CondenseLive } from "./SocialAccount/Condense.compaction.ts";
import { Departure, DepartureLive } from "./SocialAccount/Departure.policy.ts";
import { DropSocialAccount } from "./SocialAccount/DropSocialAccount.rewrite.ts";
import { Return, ReturnLive } from "./SocialAccount/Return.policy.ts";
import { DropPost } from "./Post/DropPost.rewrite.ts";
import { Post } from "./Post/Post.aggregate.ts";
import { PostDeadlines, PostDeadlinesLive } from "./Post/PostDeadlines.policy.ts";
import { PostLedger, PostLedgerLive } from "./Post/PostLedger.projection.ts";
import { PostRefresh, PostRefreshLive } from "./Post/PostRefresh.policy.ts";
import { PostRemoval, PostRemovalLive } from "./Post/PostRemoval.policy.ts";
import { PostSnapshots, PostSnapshotsLive } from "./Post/PostSnapshots.query.ts";
import { Settle, SettleLive } from "./Post/Settle.compaction.ts";
import { Settling, SettlingLive } from "./Post/Settling.policy.ts";
import { Tracking } from "./Post/Tracking.decision.ts";
import { Erasure, ErasureLive } from "./Workspace/Erasure.policy.ts";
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
      PostRemoval,
      Settling,
      SocialAccountDeadlines,
      SocialAccountRefresh,
      Departure,
      Return,
      SocialAccountRemoval,
      Erasure,
    ],
    projections: [PostLedger, SocialAccountLedger],
    queries: [PostSnapshots, SocialAccountSnapshots, Summary],
    rewrites: [DropPost, DropSocialAccount],
    compactions: [Settle, Condense],
  },
  { description: "The posts and social accounts Peal tracks, when each is refreshed, and what each refresh found." },
) {}

/**
 * The policies, projections and queries. They require the `Reader` and
 * `Usage` external systems and the `Snapshots` store.
 */
export const AnalyticsHandlers = Layer.mergeAll(
  PostDeadlinesLive,
  PostRefreshLive,
  PostRemovalLive,
  SettlingLive,
  SettleLive,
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
  SocialAccountSnapshotsLive,
  SummaryLive,
);
