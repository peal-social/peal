import * as Domain from "@alchemy.run/domain";
import { Comment } from "./Comment.aggregate.ts";

/** Removes a comment's history, its replies and their texts, and every copy views kept of it. */
export class DropComment extends Domain.Rewrite(
  "DropComment",
  { of: Comment, delete: true },
  {
    description:
      "Removes a comment's history: its replies, their texts and whether it was archived.",
  },
) {}
