import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ChannelCannotPost extends Schema.TaggedError<ChannelCannotPost>()(
  "ChannelCannotPost",
  {
    ...errorEnvelope,
    reason: Schema.Literals(["disabled", "reconnect"]).annotateKey({
      description:
        "`disabled`: the channel is turned off. `reconnect`: its account must be connected again.",
    }),
  },
  {
    description:
      "The channel cannot post now: it is turned off (`disabled`), or its account must be reconnected (`reconnect`).",
    httpApiStatus: 409,
  }
) {}
