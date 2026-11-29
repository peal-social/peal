import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class PartnerNotFound extends Schema.TaggedError<PartnerNotFound>()(
  "PartnerNotFound",
  { ...errorEnvelope },
  {
    description: "The workspace has no partner account.",
    httpApiStatus: 404,
  }
) {}
