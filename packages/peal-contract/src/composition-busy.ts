import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class CompositionBusy extends Schema.TaggedError<CompositionBusy>()(
  "CompositionBusy",
  {
    ...errorEnvelope,
    slideshowId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description:
        "The id of the slide video on the way, to follow with `GET .../media/slideshows/{id}`.",
    }),
  },
  {
    description:
      "The workspace already has a slide video queued or being composed (`slideshowId`): one is composed at a time. Nothing was asked or counted; ask again once it has ended.",
    httpApiStatus: 429,
  }
) {}
