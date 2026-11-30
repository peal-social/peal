import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Admission } from "./Generation/Admission.decision.ts";
import { Aftermath, AftermathLive } from "./Generation/Aftermath.policy.ts";
import { Dispatch, DispatchLive } from "./Generation/Dispatch.policy.ts";
import { ForgetBrief } from "./Generation/ForgetBrief.rewrite.ts";
import { Generate, GenerateLive } from "./Generation/Generate.saga.ts";
import { Generation } from "./Generation/Generation.aggregate.ts";
import { Progress, ProgressLive } from "./Generation/Progress.view.ts";
import { Starting } from "./Generation/Starting.decision.ts";
import { Studio } from "./Generation/Studio.aggregate.ts";
import { Choices } from "./Provider/Choices.view.ts";
import { KeyDisposal, KeyDisposalLive } from "./Provider/KeyDisposal.policy.ts";
import { Providers, ProvidersLive } from "./Provider/Providers.view.ts";
import { Setup } from "./Provider/Setup.aggregate.ts";
import { Day } from "./Request/Day.aggregate.ts";
import { Opening } from "./Request/Opening.decision.ts";
import { Request } from "./Request/Request.aggregate.ts";
import { RequestDeadline, RequestDeadlineLive } from "./Request/RequestDeadline.policy.ts";
import { Settling, SettlingLive } from "./Request/Settling.policy.ts";
import { Slots } from "./Request/Slots.aggregate.ts";
import { Usage } from "./Request/Usage.view.ts";

/**
 * Peal's writing assistant, as state Peal decides and keeps: every request
 * to a model counted before it is made, under the regime it falls in (the
 * workspace's own provider, the pool's day, or billing's meter) and given
 * back, kept or forgiven once it ended; the providers a workspace connects
 * with its own keys (kept in a store, never here) and the model it chose
 * for each use; the slots that keep a silent provider from starving the
 * rest; and the videos and slideshows its providers make, each asked once.
 *
 * The writing itself (rewrite, shorten, translate, hashtags, a first post)
 * is not here: it is work a language model does, described as AI processes
 * beside the models, which open and close a request around each call.
 */
export class Assistant extends Domain.Model(
  "Assistant",
  {
    aggregates: [Setup, Request, Day, Slots, Generation, Studio],
    decisions: [Opening, Admission, Starting],
    views: [Providers, Choices, Usage, Progress],
    policies: [KeyDisposal, RequestDeadline, Settling, Dispatch, Aftermath],
    sagas: [Generate],
    rewrites: [ForgetBrief],
  },
  {
    description:
      "The writing assistant: requests to models and their quota, the workspace's own providers, and its video and slideshow generations.",
  },
) {}

/**
 * The guarded views, the policies and the saga. They require the `Keys`,
 * `Allowance`, `Generators` and `Notices` external systems.
 */
export const AssistantHandlers = Layer.mergeAll(
  ProvidersLive,
  ProgressLive,
  KeyDisposalLive,
  RequestDeadlineLive,
  SettlingLive,
  DispatchLive,
  AftermathLive,
  GenerateLive,
);
