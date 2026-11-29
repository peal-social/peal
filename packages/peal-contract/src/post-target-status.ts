import { Schema } from "effect";

export const PostTargetStatusSchema = Schema.Literals([
  "pending",
  "publishing",
  "published",
  "failed",
  "unconfirmed",
  "cancelled",
]).annotate({
  description:
    "Where a post is on one channel. `pending`: waiting for its time. `publishing`: being sent. `published`: live there. `failed`: it did not go out, and `failureReason` says why. `unconfirmed`: Peal could not tell whether the platform published it, so check the platform before reposting. `cancelled`: it does not go out there.",
  identifier: "PostTargetStatus",
});

export type PostTargetStatus = typeof PostTargetStatusSchema.Type;
