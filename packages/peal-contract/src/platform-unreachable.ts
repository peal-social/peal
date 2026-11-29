import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class PlatformUnreachable extends Schema.TaggedError<PlatformUnreachable>()(
  "PlatformUnreachable",
  { ...errorEnvelope },
  {
    description:
      "The platform did not answer, or failed on its side. Nothing was connected; try again later.",
    httpApiStatus: 502,
  }
) {}
