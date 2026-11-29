import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AiModelRequired extends Schema.TaggedError<AiModelRequired>()(
  "AiModelRequired",
  { ...errorEnvelope },
  {
    description:
      "No `model` was sent and Peal knows none to use: to test a provider whose model the workspace's text is not written with and that Peal suggests none for, or to choose a provider for a use that takes a model (every use but `composition`). Send `model` in the same request. Nothing was sent or saved.",
    httpApiStatus: 422,
  }
) {}
