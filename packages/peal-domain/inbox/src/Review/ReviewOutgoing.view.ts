import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ReplyId } from "../Comment/Reply.id.ts";
import { Review } from "./Review.aggregate.ts";

/** What the social accounts' gate reads to put a reply on a review, by the review's id. Internal, in process only. */
export class ReviewOutgoing extends Domain.View(
  "ReviewOutgoing",
  {
    from: [Review],
    key: Review,
    state: Schema.Struct({
      replies: Schema.Array(Schema.Struct({ replyId: ReplyId, text: Schema.String })),
    }),
    initial: { replies: [] },
    evolve: {
      ReviewReplyWritten: (v, e) => ({
        replies: [...v.replies, { replyId: e.replyId, text: e.text }],
      }),
    },
  },
  { description: "A review's replies, for the platforms' gate to send, in process only." },
) {}
