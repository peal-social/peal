import * as Domain from "@alchemy.run/domain";
import { Analytics } from "./Analytics.model.ts";

/**
 * What a workspace's members read: a post's metrics over time, an
 * account's, and the workspace's summary over a range. Members send no
 * command: tracking follows what publishing and the accounts model
 * announce.
 */
export class MemberApi extends Domain.Api(
  "analytics",
  {
    model: Analytics,
    commands: [],
    views: [],
    streams: [],
    queries: ["PostSnapshots", "AccountSnapshots", "Summary"],
  },
  {
    description:
      "The metrics Peal reads back from the platforms: each post's over time, each connected account's followers and daily views, and the workspace's summary over a range of days.",
  },
) {}
