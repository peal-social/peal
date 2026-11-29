import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class OAuthClientNotPublished extends Schema.TaggedError<OAuthClientNotPublished>()(
  "OAuthClientNotPublished",
  { ...errorEnvelope },
  {
    description:
      "This server publishes no OAuth client for the platform: it has no client keys configured.",
    httpApiStatus: 404,
  }
) {}
