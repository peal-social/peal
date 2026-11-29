import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AudioUnavailable extends Schema.TaggedError<AudioUnavailable>()(
  "AudioUnavailable",
  {
    ...errorEnvelope,
    capability: Schema.Literals(["speech", "transcription"]).annotateKey({
      description: "`speech` for voice-overs, `transcription` for transcripts.",
    }),
    reason: Schema.Literals(["notSet", "keyUnreadable"]).annotateKey({
      description:
        "`notSet`: no provider and model are chosen for `capability`. `keyUnreadable`: the chosen provider's key can no longer be read; connect the provider again with its key.",
    }),
  },
  {
    description:
      "The workspace makes no voice-over (`capability` `speech`) or no transcript (`transcription`): no provider and model are chosen for it (`notSet`: `PUT .../assistant/models/{capability}`), or the chosen provider's key can no longer be read (`keyUnreadable`: connect the provider again with its key). Nothing was asked or counted.",
    httpApiStatus: 409,
  }
) {}
