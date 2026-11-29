import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class MediaInUse extends Schema.TaggedError<MediaInUse>()(
  "MediaInUse",
  {
    ...errorEnvelope,
    postIds: Schema.Array(
      Schema.String.annotate({ format: "uuid" })
    ).annotateKey({
      description:
        "The ids of the posts scheduled or publishing that show the media.",
    }),
    articleIds: Schema.Array(
      Schema.String.annotate({ format: "uuid" })
    ).annotateKey({
      description:
        "The ids of the articles scheduled or publishing that show the media.",
    }),
  },
  {
    description:
      "Posts or articles that are scheduled or publishing show the media, so it may not be deleted: `postIds` lists the posts, `articleIds` the articles. Take them back to draft, remove the media and schedule them again, or wait until they have gone out.",
    httpApiStatus: 409,
  }
) {}
