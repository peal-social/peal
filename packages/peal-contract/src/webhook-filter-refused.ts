import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WebhookFilterRefused extends Schema.TaggedError<WebhookFilterRefused>()(
  "WebhookFilterRefused",
  {
    ...errorEnvelope,
    field: Schema.Literals(["channelIds", "workspaceIds"]).annotateKey({
      description: "The filter refused.",
    }),
  },
  {
    description:
      "Only an endpoint of the `partner` scope hears more than its own workspace, so only it takes `workspaceIds`; a filter is a list of ids, so many at most. `field` names the filter refused: nothing was saved.",
    httpApiStatus: 422,
  }
) {}
