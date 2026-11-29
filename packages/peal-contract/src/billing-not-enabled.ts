import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class BillingNotEnabled extends Schema.TaggedError<BillingNotEnabled>()(
  "BillingNotEnabled",
  { ...errorEnvelope },
  {
    description:
      "This server does not bill workspaces: it has no plans, and nothing to order, cancel or withdraw from.",
    httpApiStatus: 404,
  }
) {}
