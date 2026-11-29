import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WebhooksNotConfigured extends Schema.TaggedError<WebhooksNotConfigured>()(
  "WebhooksNotConfigured",
  { ...errorEnvelope },
  {
    description:
      "This server cannot keep a signing secret: its operator has not set the keys that encrypt them (`PEAL_TOKEN_KEYS`). Nothing was saved.",
    httpApiStatus: 503,
  }
) {}
