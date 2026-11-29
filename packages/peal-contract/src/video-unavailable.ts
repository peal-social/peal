import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class VideoUnavailable extends Schema.TaggedError<VideoUnavailable>()(
  "VideoUnavailable",
  {
    ...errorEnvelope,
    reason: Schema.Literals(["notSet", "keyUnreadable"]).annotateKey({
      description:
        "`notSet`: no provider and model are chosen for videos. `keyUnreadable`: the chosen provider's key can no longer be read; connect the provider again with its key.",
    }),
  },
  {
    description:
      "The workspace makes no video: no provider and model are chosen for videos (`notSet`: `PUT .../assistant/models/video`), or the chosen provider's key can no longer be read (`keyUnreadable`: connect the provider again with its key). Nothing was asked or counted.",
    httpApiStatus: 409,
  }
) {}
