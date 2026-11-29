import * as Domain from "@alchemy.run/domain";
import { Activity } from "./Activity.model.ts";

/** What a workspace's owners reach: its activity log. */
export class ActivityApi extends Domain.Api(
  "activity",
  { model: Activity, commands: [], views: [], streams: [], queries: ["ActivityList"] },
  { description: "A workspace's activity log: who changed what, through which application, kept 90 days." },
) {}
