import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AlreadyMember extends Schema.TaggedError<AlreadyMember>()(
  "AlreadyMember",
  { ...errorEnvelope },
  {
    description:
      "The address belongs to a member of the workspace already: nobody was invited.",
    httpApiStatus: 409,
  }
) {}
