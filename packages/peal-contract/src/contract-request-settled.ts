import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ContractRequestSettled extends Schema.TaggedError<ContractRequestSettled>()(
  "ContractRequestSettled",
  {
    ...errorEnvelope,
    status: Schema.String.annotateKey({
      description:
        "Where the request stands: `applied`, `refused` or `closed`.",
    }),
  },
  {
    description:
      "The request was already applied, refused or closed: nothing more is done with it.",
    httpApiStatus: 409,
  }
) {}
