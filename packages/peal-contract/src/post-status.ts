import { Schema } from "effect";

export const PostStatusSchema = Schema.Literals([
  "draft",
  "awaitingApproval",
  "scheduled",
  "publishing",
  "finished",
  "cancelled",
]).annotate({
  description:
    "Where a post is in its life. `draft`: it has no time yet. `awaitingApproval`: it has a time, and waits for someone to approve it, in a workspace that asks for approvals. `scheduled`: it goes out at its time. `publishing`: it is going out on its channels. `finished`: every channel has its result, and `outcome` tells how it ended. `cancelled`: it was cancelled before it went out.",
  identifier: "PostStatus",
});

export type PostStatus = typeof PostStatusSchema.Type;
