import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyInvitations extends Schema.TaggedError<TooManyInvitations>()(
  "TooManyInvitations",
  { ...errorEnvelope },
  {
    description:
      "The workspace has 100 invitations pending, the most it may: revoke some before inviting anyone else.",
    httpApiStatus: 409,
  }
) {}
