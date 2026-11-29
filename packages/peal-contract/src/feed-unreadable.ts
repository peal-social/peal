import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class FeedUnreadable extends Schema.TaggedError<FeedUnreadable>()(
  "FeedUnreadable",
  {
    ...errorEnvelope,
    reason: Schema.Literals([
      "notAFeed",
      "tooLarge",
      "unreachable",
    ]).annotateKey({
      description:
        "`unreachable`: the address gave no answer Peal could use. `notAFeed`: it gave something other than RSS 2.0, Atom 1.0 or JSON Feed 1.1. `tooLarge`: its body is larger than Peal reads.",
    }),
  },
  {
    description:
      "Peal read the address and could not take what it gave as a feed: `reason` says why. Nothing was kept.",
    httpApiStatus: 422,
  }
) {}
