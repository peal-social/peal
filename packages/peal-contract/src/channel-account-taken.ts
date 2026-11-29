import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ChannelAccountTaken extends Schema.TaggedError<ChannelAccountTaken>()(
  "ChannelAccountTaken",
  {
    ...errorEnvelope,
    channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description:
        "The id of the workspace's channel of that account: the channel itself when it is moved to the workspace it is in.",
    }),
  },
  {
    description:
      "The workspace the channel is moved to has a channel of the same account already (`channelId`), or is the workspace it is in. Nothing was moved.",
    httpApiStatus: 409,
  }
) {}
