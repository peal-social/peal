import * as Domain from "@alchemy.run/domain";
import { Analytics } from "./Analytics.model.ts";

/**
 * What a workspace's members read: a post's metrics over time, an
 * social account's, and the workspace's summary over a range. Members send no
 * command: tracking follows what publishing and the social accounts model
 * announce.
 */
export class MemberApi extends Domain.Api(
  "analytics",
  {
    model: Analytics,
    commands: [],
    views: [],
    streams: [],
    queries: [
      "PostSnapshots",
      "PostTimeline",
      "SocialAccountSnapshots",
      "Summary",
      "Comparison",
      "BestTimes",
      "Posts",
      "Days",
      "Engagement",
      "CountedPlatforms",
      "Delta",
      "ContentDecay",
      "PostingFrequency",
    ],
  },
  {
    description:
      "The metrics Peal reads back from the platforms: each post's over time, each connected social account's followers and daily views, the workspace's summary over a range of days beside the range before, when each account's posts did best, and the posts and days a report lists.",
  },
) {}
