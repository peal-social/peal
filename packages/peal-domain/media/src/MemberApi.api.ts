import * as Domain from "@alchemy.run/domain";
import { Media } from "./Media.model.ts";

/** What a workspace's members reach: declaring, sending, describing, reading and deleting its files. */
export class MemberApi extends Domain.Api(
  "media",
  {
    model: Media,
    commands: ["CreateUpload", "CompleteUpload", "DescribeAsset", "MarkAiGenerated", "DeleteAsset"],
    views: ["Details", "Usage"],
    streams: [],
    queries: ["Target", "Download", "List"],
  },
  {
    description:
      "A workspace's files: declare one, send its bytes straight to the bucket with the signed requests, complete it, follow it until it is ready, describe it, say whether AI made it, delete it, and read what the workspace's files count against its storage.",
  },
) {}
