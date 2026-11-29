import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const MediaSourceFailureSchema = Schema.Literals([
  "unknownHost",
  "noAnswer",
  "badStatus",
  "tooManyRedirects",
  "tooSlow",
]).annotate({
  description:
    "Why a file could not be fetched from its address. `unknownHost`: its host does not resolve. `noAnswer`: the host did not answer, or broke off. `badStatus`: it answered something other than the file, with `status`. `tooManyRedirects`: it redirected more than three times. `tooSlow`: the file did not arrive within the time an import has.",
  identifier: "MediaSourceFailure",
});

export type MediaSourceFailure = typeof MediaSourceFailureSchema.Type;

export class MediaSourceUnreachable extends Schema.TaggedError<MediaSourceUnreachable>()(
  "MediaSourceUnreachable",
  {
    ...errorEnvelope,
    reason: MediaSourceFailureSchema.annotateKey({
      description: "Why the file could not be fetched.",
    }),
    status: Schema.NullOr(Schema.Int).annotateKey({
      description:
        "The HTTP status the host answered, for `badStatus`; null otherwise.",
    }),
  },
  {
    description:
      "The file could not be fetched from its address: `reason` says why (`unknownHost`, `noAnswer`, `badStatus` with the host's `status`, `tooManyRedirects`, or `tooSlow` when it did not arrive within 90 seconds). Nothing was stored. A file too slow to import can be uploaded instead.",
    httpApiStatus: 422,
  }
) {}
