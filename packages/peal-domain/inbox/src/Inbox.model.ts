import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { SocialAccount } from "./SocialAccount/SocialAccount.aggregate.ts";
import { Departure, DepartureLive } from "./SocialAccount/Departure.policy.ts";
import { DropSocialAccount } from "./SocialAccount/DropSocialAccount.rewrite.ts";
import { Answering } from "./Automation/Answering.decision.ts";
import { Automation } from "./Automation/Automation.aggregate.ts";
import { Details, DetailsLive } from "./Automation/Details.view.ts";
import { DropAutomation } from "./Automation/DropAutomation.rewrite.ts";
import { Ending } from "./Automation/Ending.decision.ts";
import { Starting } from "./Automation/Starting.decision.ts";
import { Stopping } from "./Automation/Stopping.decision.ts";
import { Triggering, TriggeringLive } from "./Automation/Triggering.policy.ts";
import { Comment } from "./Comment/Comment.aggregate.ts";
import { Delivery, DeliveryLive } from "./Comment/Delivery.saga.ts";
import { Dispatch, DispatchLive } from "./Comment/Dispatch.policy.ts";
import { DropComment } from "./Comment/DropComment.rewrite.ts";
import { Handling, HandlingLive } from "./Comment/Handling.view.ts";
import { Outgoing } from "./Comment/Outgoing.view.ts";
import { Refund, RefundLive } from "./Comment/Refund.policy.ts";
import { Deadlines, DeadlinesLive } from "./Thread/Deadlines.policy.ts";
import { DropThread } from "./Thread/DropThread.rewrite.ts";
import { Due, DueLive } from "./Thread/Due.query.ts";
import { Following } from "./Thread/Following.decision.ts";
import { Forgetting, ForgettingLive } from "./Thread/Forgetting.policy.ts";
import { Removal, RemovalLive } from "./Thread/Removal.policy.ts";
import { Schedule, ScheduleLive } from "./Thread/Schedule.projection.ts";
import { Thread } from "./Thread/Thread.aggregate.ts";
import { Erasing, ErasingLive } from "./Workspace/Erasing.policy.ts";
import { Erasure, ErasureLive } from "./Workspace/Erasure.saga.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";
import { DropReview } from "./Review/DropReview.rewrite.ts";
import { Review } from "./Review/Review.aggregate.ts";
import { ReviewCheck, ReviewCheckLive } from "./Review/ReviewCheck.saga.ts";
import { ReviewDelivery, ReviewDeliveryLive } from "./Review/ReviewDelivery.saga.ts";
import { ReviewDispatch, ReviewDispatchLive } from "./Review/ReviewDispatch.policy.ts";
import { ReviewOutgoing } from "./Review/ReviewOutgoing.view.ts";
import { ReviewRetention, ReviewRetentionLive } from "./Review/ReviewRetention.policy.ts";

/**
 * Peal's inbox: the comments under the posts Peal published, read from
 * each platform on a schedule, and what the workspace does with them:
 * replies sent once, comments archived, automations that answer by
 * themselves; and the reviews of business locations, answered in person.
 * What the platforms gave is kept in the comments' and reviews' stores,
 * never in the event log; what Peal decides is an event.
 */
export class Inbox extends Domain.Model(
  "Inbox",
  {
    aggregates: [Thread, Comment, Automation, SocialAccount, Workspace, Review],
    decisions: [Following, Starting, Stopping, Ending, Answering],
    views: [Handling, Outgoing, Details, ReviewOutgoing],
    policies: [Deadlines, Forgetting, Removal, Dispatch, Refund, Triggering, Departure, Erasing, ReviewDispatch, ReviewRetention],
    projections: [Schedule],
    sagas: [Delivery, Erasure, ReviewDelivery, ReviewCheck],
    queries: [Due],
    rewrites: [DropComment, DropThread, DropSocialAccount, DropAutomation, DropReview],
  },
  {
    description:
      "Comments under the posts Peal published, and what the workspace does with them: replies sent once, archived comments, and automations that answer by themselves.",
  },
) {}

/**
 * The policies, sagas, projection, query and who may read each guarded
 * view. They require the `Gate` and `Allowance` external systems and the
 * `CommentStore`, `ReviewStore`, `ThreadIndex` and `Members` ports.
 */
export const InboxHandlers = Layer.mergeAll(
  HandlingLive,
  DetailsLive,
  DeadlinesLive,
  ForgettingLive,
  RemovalLive,
  DispatchLive,
  RefundLive,
  TriggeringLive,
  DepartureLive,
  ErasingLive,
  ScheduleLive,
  DueLive,
  DeliveryLive,
  ErasureLive,
  ReviewDispatchLive,
  ReviewRetentionLive,
  ReviewDeliveryLive,
  ReviewCheckLive,
);
