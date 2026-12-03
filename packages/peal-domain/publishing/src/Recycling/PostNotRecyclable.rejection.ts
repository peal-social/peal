import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";

/**
 * The post cannot be the source of a rule: it never went out and is not on
 * its way (`draft`, `awaitingApproval`, `cancelled`), another rule repeats
 * it (`repeating`), or a rule made it (`occurrence`). The old server's
 * spellings.
 */
export class PostNotRecyclable extends Domain.Rejection(
  "PostNotRecyclable",
  {
    postId: PostId,
    reason: Schema.Literals(["draft", "awaitingApproval", "cancelled", "repeating", "occurrence"]),
  },
  {
    httpApiStatus: 409,
    description:
      "The post cannot repeat: it is a draft, waits for an approval, was cancelled, already repeats, or a rule made it.",
  },
) {}
