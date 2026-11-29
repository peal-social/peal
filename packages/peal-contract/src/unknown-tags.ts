import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class UnknownTags extends Schema.TaggedError<UnknownTags>()(
  "UnknownTags",
  {
    ...errorEnvelope,
    tagIds: Schema.Array(Schema.String).annotateKey({
      description:
        "The tag ids the request named that are not the workspace's, as it wrote them.",
    }),
  },
  {
    description:
      "Some tags asked for are not the workspace's: `tagIds` lists them.",
    httpApiStatus: 422,
  }
) {}
