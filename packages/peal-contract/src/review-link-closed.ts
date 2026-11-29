import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const ReviewLinkClosureSchema = Schema.Literals([
  "expired",
  "revoked",
  "published",
  "cancelled",
  "deleted",
]).annotate({
  description:
    "Why a review link no longer shows its post: the link `expired` or was `revoked`, or the post was `published` (or is going out), `cancelled` or `deleted`.",
  identifier: "ReviewLinkClosure",
});

export type ReviewLinkClosure = typeof ReviewLinkClosureSchema.Type;

export class ReviewLinkClosed extends Schema.TaggedError<ReviewLinkClosed>()(
  "ReviewLinkClosed",
  {
    ...errorEnvelope,
    reason: ReviewLinkClosureSchema.annotateKey({
      description: "Why the link no longer shows its post.",
    }),
  },
  {
    description:
      "The review link no longer shows its post. `reason` says why: the link expired or was revoked, or the post was published, cancelled or deleted.",
    httpApiStatus: 410,
  }
) {}
