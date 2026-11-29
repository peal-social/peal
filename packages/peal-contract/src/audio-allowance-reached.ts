import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export class AudioAllowanceReached extends Schema.TaggedError<AudioAllowanceReached>()(
  "AudioAllowanceReached",
  {
    ...errorEnvelope,
    capability: Schema.Literals(["speech", "transcription"]).annotateKey({
      description: "`speech` for voice-overs, `transcription` for transcripts.",
    }),
    dailyLimit: Schema.Int.annotateKey({
      description:
        "How many voice-overs or transcripts a workspace may ask for each day.",
    }),
    resetsAt: InstantSchema.annotateKey({
      description:
        "When the day's count starts again, at midnight UTC (ISO 8601).",
    }),
  },
  {
    description:
      "The workspace asked for `dailyLimit` voice-overs (`capability` `speech`) or transcripts (`transcription`) today, the most a day allows, whatever each ended with; ask again from `resetsAt`. Nothing was asked.",
    httpApiStatus: 429,
  }
) {}
