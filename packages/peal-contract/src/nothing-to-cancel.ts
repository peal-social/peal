import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class NothingToCancel extends Schema.TaggedError<NothingToCancel>()(
  "NothingToCancel",
  { ...errorEnvelope },
  {
    description:
      "The workspace has no subscription to cancel, or it is already set to end.",
    httpApiStatus: 409,
  }
) {}
