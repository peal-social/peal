import * as Domain from "@alchemy.run/domain";
import { Post } from "./Post.aggregate.ts";

/** Removes a post's events: it settled (its metrics stay in the store), or its social account was forgotten, or its workspace erased (its metrics go too). */
export class DropPost extends Domain.Rewrite(
  "DropPost",
  { of: Post, delete: true },
  {
    description:
      "Removes a tracked post's events; the policy that runs it says whether its metrics go too.",
  },
) {}
