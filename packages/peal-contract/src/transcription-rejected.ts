import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TranscriptionRejected extends Schema.TaggedError<TranscriptionRejected>()(
  "TranscriptionRejected",
  {
    ...errorEnvelope,
    maxBytes: Schema.Int.annotateKey({
      description: "The largest file a transcript is made of, in bytes.",
    }),
    reason: Schema.Literals(["notAudio", "notReady", "tooLarge"]).annotateKey({
      description:
        "`notAudio`: the file is no audio or video. `notReady`: it is not ready yet. `tooLarge`: it is larger than `maxBytes`.",
    }),
  },
  {
    description:
      "The file is no audio or video (`notAudio`), is not ready yet (`notReady`: wait until it is), or is larger than a transcript takes (`tooLarge`: at most `maxBytes`). Nothing was asked or counted.",
    httpApiStatus: 422,
  }
) {}
