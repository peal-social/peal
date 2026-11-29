import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WebhookHeadersRefused extends Schema.TaggedError<WebhookHeadersRefused>()(
  "WebhookHeadersRefused",
  { ...errorEnvelope },
  {
    description:
      "A header given without `value` keeps the value the endpoint has under that name: the endpoint has none, so give its value. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
