import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Account } from "./Account/Account.aggregate.ts";
import { AccountDeadlines, AccountDeadlinesLive } from "./Account/AccountDeadlines.policy.ts";
import { AccountLedger, AccountLedgerLive } from "./Account/AccountLedger.projection.ts";
import { AccountRefresh, AccountRefreshLive } from "./Account/AccountRefresh.policy.ts";
import { AccountRemoval, AccountRemovalLive } from "./Account/AccountRemoval.policy.ts";
import { AccountSnapshots, AccountSnapshotsLive } from "./Account/AccountSnapshots.query.ts";
import { AccountTracking } from "./Account/AccountTracking.decision.ts";
import { Claim } from "./Account/Claim.aggregate.ts";
import { Condense, CondenseLive } from "./Account/Condense.compaction.ts";
import { Departure, DepartureLive } from "./Account/Departure.policy.ts";
import { DropAccount } from "./Account/DropAccount.rewrite.ts";
import { Return, ReturnLive } from "./Account/Return.policy.ts";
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
 * Peal's analytics: the posts and connected accounts it tracks after they
 * go live, when each is refreshed next, how each refresh ended, and when
 * tracking ends. What a platform answered (metrics, snapshots, an
 * account's days) is a fact, kept in the `Snapshots` store, never an
 * event.
 */
export class Analytics extends Domain.Model(
  "Analytics",
  {
    aggregates: [Post, Account, Claim, Workspace],
    decisions: [Tracking, AccountTracking],
    policies: [
      PostDeadlines,
      PostRefresh,
      PostRemoval,
      Settling,
      AccountDeadlines,
      AccountRefresh,
      Departure,
      Return,
      AccountRemoval,
      Erasure,
    ],
    projections: [PostLedger, AccountLedger],
    queries: [PostSnapshots, AccountSnapshots, Summary],
    rewrites: [DropPost, DropAccount],
    compactions: [Settle, Condense],
  },
  { description: "The posts and accounts Peal tracks, when each is refreshed, and what each refresh found." },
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
  AccountDeadlinesLive,
  AccountRefreshLive,
  DepartureLive,
  ReturnLive,
  AccountRemovalLive,
  ErasureLive,
  PostLedgerLive,
  AccountLedgerLive,
  PostSnapshotsLive,
  AccountSnapshotsLive,
  SummaryLive,
);
