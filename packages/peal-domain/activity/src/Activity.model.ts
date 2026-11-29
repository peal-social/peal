import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { RequestLimit } from "./Limit/RequestLimit.view.ts";
import { WorkspaceRequestLimit } from "./Limit/WorkspaceRequestLimit.aggregate.ts";
import { ActivityDay } from "./Log/ActivityDay.aggregate.ts";
import { ActivityExpiry, ActivityExpiryLive } from "./Log/ActivityExpiry.policy.ts";
import { ActivityLedger, ActivityLedgerLive } from "./Log/ActivityLedger.projection.ts";
import { ActivityList, ActivityListLive } from "./Log/ActivityList.query.ts";
import { ActivityRemoval, ActivityRemovalLive } from "./Log/ActivityRemoval.policy.ts";
import { DropActivityDay } from "./Log/DropActivityDay.rewrite.ts";

/**
 * Peal's activity: each workspace's log of the requests that changed
 * something, kept 90 days, and the request limit staff give a workspace.
 */
export class Activity extends Domain.Model(
  "Activity",
  {
    aggregates: [ActivityDay, WorkspaceRequestLimit],
    views: [RequestLimit],
    policies: [ActivityExpiry, ActivityRemoval],
    projections: [ActivityLedger],
    queries: [ActivityList],
    rewrites: [DropActivityDay],
  },
  { description: "Each workspace's activity log and its own request limit." },
) {}

/** The policies, the projection and the query. They require the ActivityIndex. */
export const ActivityHandlers = Layer.mergeAll(ActivityExpiryLive, ActivityRemovalLive, ActivityLedgerLive, ActivityListLive);
