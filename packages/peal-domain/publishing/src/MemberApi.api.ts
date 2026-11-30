import * as Domain from "@alchemy.run/domain";
import { Publishing } from "./Publishing.model.ts";

/** What a workspace's members reach: their posts, from draft to what went out, and approvals. */
export class MemberApi extends Domain.Api(
  "publishing",
  {
    model: Publishing,
    commands: [
      "CreatePost",
      "EditPost",
      "SchedulePost",
      "SendPost",
      "UnschedulePost",
      "CancelPost",
      "DeletePost",
      "RetryTarget",
      "ConfirmTarget",
      "ApprovePost",
      "RejectPost",
      "ChooseApprovals",
    ],
    views: ["Details", "Approvals"],
    streams: [],
    queries: [],
  },
  {
    description:
      "A workspace's posts: write them, give them a time or send them now, take them back, cancel or delete them, retry or confirm what did not go out, and approve what waits.",
  },
) {}
