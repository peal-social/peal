import * as Domain from "@alchemy.run/domain";
import { Inbox } from "./Inbox.model.ts";

/** What a workspace's members reach: answering and archiving comments, and their automations. */
export class MemberApi extends Domain.Api(
  "inbox",
  {
    model: Inbox,
    commands: [
      "ReplyToComment",
      "ConfirmReply",
      "ArchiveComment",
      "OpenComment",
      "StartAutomation",
      "ChangeAutomation",
      "PauseAutomation",
      "ResumeAutomation",
      "StopAutomation",
      "ReplyToReview",
    ],
    views: ["Handling", "Details"],
    streams: [],
    queries: [],
  },
  {
    description:
      "The comments under a workspace's posts: answer them once each, settle a reply in doubt, archive them, and run automations that answer by themselves.",
  },
) {}
