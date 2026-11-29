import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const PrivateReplyRefusalSchema = Schema.Literals([
  "ownComment",
  "gone",
  "tooOld",
]).annotate({
  description:
    "Why a comment cannot get a private reply. `ownComment`: the channel's own account wrote it. `gone`: the platform no longer shows it. `tooOld`: it was written longer ago than the platform's seven days allow, less an hour Peal keeps in hand.",
  identifier: "PrivateReplyRefusal",
});

export type PrivateReplyRefusal = typeof PrivateReplyRefusalSchema.Type;

export class PrivateReplyNotPossible extends Schema.TaggedError<PrivateReplyNotPossible>()(
  "PrivateReplyNotPossible",
  {
    ...errorEnvelope,
    reason: PrivateReplyRefusalSchema.annotateKey({
      description: "Why the comment cannot get a private reply.",
    }),
  },
  {
    description:
      "The comment cannot get a private reply: the channel's own account wrote it (`ownComment`), the platform no longer shows it (`gone`), or it was written longer ago than the platform's seven days allow, less Peal's hour (`tooOld`). Nothing was journalled, nor asked of the platform.",
    httpApiStatus: 409,
  }
) {}
