import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class VideoBusy extends Schema.TaggedError<VideoBusy>()(
  "VideoBusy",
  {
    ...errorEnvelope,
    generationId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description:
        "The id of the video on the way, to follow with `GET .../media/videos/generations/{id}`.",
    }),
  },
  {
    description:
      "The workspace already has a video queued or being made (`generationId`): one is made at a time. Nothing was asked or counted; ask again once it has ended.",
    httpApiStatus: 429,
  }
) {}
