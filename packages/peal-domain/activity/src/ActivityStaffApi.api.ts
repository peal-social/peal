import * as Domain from "@alchemy.run/domain";
import { Activity } from "./Activity.model.ts";

/** What the server's staff reach: a workspace's own request limit. */
export class ActivityStaffApi extends Domain.Api(
  "activity-staff",
  { model: Activity, commands: ["SetRequestLimit", "ClearRequestLimit"], views: [], streams: [], queries: [] },
  { description: "A workspace's own request limit, as the server's staff set it on request." },
) {}
