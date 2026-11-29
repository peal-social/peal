import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class UnknownMedia extends Schema.TaggedError<UnknownMedia>()(
  "UnknownMedia",
  {
    ...errorEnvelope,
    mediaIds: Schema.Array(Schema.String).annotateKey({
      description:
        "The media ids the request named that are not the workspace's or not ready, as it wrote them.",
    }),
  },
  {
    description:
      "Some media attached are not the workspace's, or not ready to show: `mediaIds` lists them.",
    httpApiStatus: 422,
  }
) {}
