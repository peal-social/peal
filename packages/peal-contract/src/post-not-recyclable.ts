import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const NotRecyclableReasonSchema = Schema.Literals([
  "draft",
  "awaitingApproval",
  "cancelled",
  "repeating",
  "occurrence",
  "noChannels",
]).annotate({
  description:
    "Why a post cannot repeat. `draft`, `awaitingApproval`, `cancelled`: it never went out and is not on its way. `repeating`: another rule repeats it already. `occurrence`: a rule made it. `noChannels`: none of its channels is connected any more.",
  identifier: "NotRecyclableReason",
});

export type NotRecyclableReason = typeof NotRecyclableReasonSchema.Type;

export class PostNotRecyclable extends Schema.TaggedError<PostNotRecyclable>()(
  "PostNotRecyclable",
  {
    ...errorEnvelope,
    postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description: "The id of the post that cannot repeat.",
    }),
    reason: NotRecyclableReasonSchema.annotateKey({
      description: "Why the post cannot repeat.",
    }),
  },
  {
    description:
      "The post cannot repeat, for `reason`: it is a draft, waits for an approval or was cancelled; another rule repeats it already (stop that one first); a rule made it; or none of its channels is connected any more.",
    httpApiStatus: 409,
  }
) {}
