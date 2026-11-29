import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class VideoGenerationNotFound extends Schema.TaggedError<VideoGenerationNotFound>()(
  "VideoGenerationNotFound",
  { ...errorEnvelope },
  {
    description:
      "The workspace asked for no video with this id, or it was deleted with its workspace.",
    httpApiStatus: 404,
  }
) {}
