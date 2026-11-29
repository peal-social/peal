import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class UploadIncomplete extends Schema.TaggedError<UploadIncomplete>()(
  "UploadIncomplete",
  { ...errorEnvelope },
  {
    description:
      "The file, or one of its parts, has not reached the store yet. Send what is missing, then complete the upload again.",
    httpApiStatus: 409,
  }
) {}
