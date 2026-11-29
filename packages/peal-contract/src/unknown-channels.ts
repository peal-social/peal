import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class UnknownChannels extends Schema.TaggedError<UnknownChannels>()(
  "UnknownChannels",
  {
    ...errorEnvelope,
    channelIds: Schema.Array(Schema.String).annotateKey({
      description:
        "The channel ids the request named that are not connected to the workspace, as it wrote them.",
    }),
  },
  {
    description:
      "Some channels asked for are not connected to the workspace: `channelIds` lists them.",
    httpApiStatus: 422,
  }
) {}
