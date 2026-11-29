import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { ByteCountSchema } from "./int64.ts";

export class MediaTooLarge extends Schema.TaggedError<MediaTooLarge>()(
  "MediaTooLarge",
  {
    ...errorEnvelope,
    byteSize: ByteCountSchema.annotateKey({
      description: "The size declared for the file, in bytes.",
    }),
    kind: Schema.Literals(["image", "video", "document", "audio"]).annotateKey({
      description: "The kind of file, as its content type gives it.",
    }),
    maxByteSize: ByteCountSchema.annotateKey({
      description: "The largest file Peal stores for this kind, in bytes.",
    }),
  },
  {
    description:
      "The file is larger than Peal stores for its kind: 16 MiB for an image, 1 GiB for a video, 100 MiB for a document or an audio file.",
    httpApiStatus: 422,
  }
) {}
