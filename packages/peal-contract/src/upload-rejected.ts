import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { RejectionReasonSchema } from "./media-status.ts";

export class UploadRejected extends Schema.TaggedError<UploadRejected>()(
  "UploadRejected",
  {
    ...errorEnvelope,
    reason: RejectionReasonSchema.annotateKey({
      description: "How the stored file differs from the one declared.",
    }),
  },
  {
    description:
      "The stored file does not have the declared size or type. It was deleted, and the media is rejected.",
    httpApiStatus: 422,
  }
) {}
