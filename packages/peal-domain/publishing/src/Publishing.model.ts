import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Approvals, ApprovalsLive } from "./Approval/Approvals.view.ts";
import { Settings } from "./Approval/Settings.aggregate.ts";
import { Fingerprints } from "./Duplicates/Fingerprints.aggregate.ts";
import { Details, DetailsLive } from "./Post/Details.view.ts";
import { Outgoing } from "./Post/Outgoing.view.ts";
import { Post } from "./Post/Post.aggregate.ts";
import { Release, ReleaseLive } from "./Post/Release.policy.ts";
import { Scheduling } from "./Post/Scheduling.decision.ts";
import { Sending } from "./Post/Sending.decision.ts";
import { Timing, TimingLive } from "./Post/Timing.policy.ts";
import { Slot } from "./Queue/Slot.aggregate.ts";
import { Dispatch, DispatchLive } from "./Send/Dispatch.policy.ts";
import { SendTarget, SendTargetLive } from "./Send/SendTarget.saga.ts";

/**
 * Peal's publishing: posts and their targets on each connected account,
 * the time each goes out at, the approvals a workspace asks for, and the
 * calls to the platforms that send each post once.
 */
export class Publishing extends Domain.Model(
  "Publishing",
  {
    aggregates: [Post, Settings, Slot, Fingerprints],
    decisions: [Scheduling, Sending],
    views: [Details, Outgoing, Approvals],
    policies: [Timing, Dispatch, Release],
    sagas: [SendTarget],
  },
  {
    description:
      "Posts and their targets on each connected account: their time, their approval, and the calls that send each one once.",
  },
) {}

/**
 * The policies, the saga and who may read each guarded view. They require
 * the `Platform` and `Allowance` external systems.
 */
export const PublishingHandlers = Layer.mergeAll(
  DetailsLive,
  ApprovalsLive,
  TimingLive,
  DispatchLive,
  ReleaseLive,
  SendTargetLive,
);
