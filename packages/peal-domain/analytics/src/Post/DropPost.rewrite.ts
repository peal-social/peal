import * as Domain from "@alchemy.run/domain";
import { Post } from "./Post.aggregate.ts";

/** Removes a post Peal no longer keeps: its retention ended, its social account was forgotten, or its workspace erased. */
export class DropPost extends Domain.Rewrite(
  "DropPost",
  { of: Post, delete: true },
  { description: "Removes a tracked post and everything built from it." },
) {}
