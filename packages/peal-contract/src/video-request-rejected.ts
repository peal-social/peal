import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class VideoRequestRejected extends Schema.TaggedError<VideoRequestRejected>()(
  "VideoRequestRejected",
  {
    ...errorEnvelope,
    reason: Schema.Literals([
      "aspectNotOffered",
      "durationNotOffered",
      "imageNotOffered",
      "imageNotFound",
    ]).annotateKey({
      description:
        "`aspectNotOffered`: the provider does not make this aspect. `durationNotOffered`: it does not take this length, or takes none. `imageNotOffered`: it takes no first frame. `imageNotFound`: `imageMediaId` names no ready image of the workspace's library.",
    }),
  },
  {
    description:
      "The provider chosen for videos does not make this aspect (`aspectNotOffered`), does not take this length or takes none (`durationNotOffered`), or takes no first frame (`imageNotOffered`); or `imageMediaId` names no ready image of the workspace's library (`imageNotFound`). What each provider takes is `peal-contract/ai-providers`' `video`. Nothing was asked or counted.",
    httpApiStatus: 422,
  }
) {}
