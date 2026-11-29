import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class InvalidTimeZone extends Schema.TaggedError<InvalidTimeZone>()(
  "InvalidTimeZone",
  {
    ...errorEnvelope,
    timeZone: Schema.String.annotateKey({
      description: "The time zone the request gave, as it gave it.",
    }),
  },
  {
    description:
      "The time zone is not an IANA time zone such as Europe/Paris. Offsets such as +01:00 are refused.",
    httpApiStatus: 422,
  }
) {}
