import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class InboxActionFailed extends Schema.TaggedError<InboxActionFailed>()(
  "InboxActionFailed",
  {
    ...errorEnvelope,
    reason: Schema.String.annotateKey({
      description:
        "Why the platform did not do it: `rateLimited`, `platformUnavailable`, `reconnectNeeded`, `channelUnavailable`, `commentGone` or `refused`.",
    }),
  },
  {
    description:
      "The platform did not do what was asked, and nothing changed in Peal: asking again is safe.",
    httpApiStatus: 502,
  }
) {}
