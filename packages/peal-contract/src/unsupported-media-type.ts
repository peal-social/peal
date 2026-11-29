import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class UnsupportedMediaType extends Schema.TaggedError<UnsupportedMediaType>()(
  "UnsupportedMediaType",
  {
    ...errorEnvelope,
    contentType: Schema.String.annotateKey({
      description: "The content type declared for the file.",
    }),
  },
  {
    description:
      "Peal does not store files of this content type. It takes JPEG, PNG, GIF and WebP images, MP4 and QuickTime videos, PDF documents, and MP3, M4A and WAV audio.",
    httpApiStatus: 422,
  }
) {}
