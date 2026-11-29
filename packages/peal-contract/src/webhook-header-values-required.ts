import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WebhookHeaderValuesRequired extends Schema.TaggedError<WebhookHeaderValuesRequired>()(
  "WebhookHeaderValuesRequired",
  { ...errorEnvelope },
  {
    description:
      "The new `url` is on another origin (scheme, host or port) than the endpoint's, and the endpoint has headers: their values are never sent to another origin. Send `headers` again in the same request, each with its `value`, or `[]` to remove them. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
