import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class LookupInputInvalid extends Schema.TaggedError<LookupInputInvalid>()(
  "LookupInputInvalid",
  { ...errorEnvelope },
  {
    description:
      "The lookup refused its input: a field it does not take, or a value outside what the lookup's description allows.",
    httpApiStatus: 422,
  }
) {}
