import * as Domain from "@alchemy.run/domain";
import { Activity } from "./Activity.model.ts";

/**
 * What the server itself reaches, in process only: it records each changing
 * request, and the rate limiter reads a workspace's own limit. None of it has
 * middleware, so it must never be served over the network.
 */
export class ActivityInternalApi extends Domain.Api(
  "activity-internal",
  { model: Activity, commands: ["RecordActivity"], views: ["RequestLimit"], streams: [], queries: [] },
  { description: "The activity log and the request limit as the server reaches them, in process." },
) {}
