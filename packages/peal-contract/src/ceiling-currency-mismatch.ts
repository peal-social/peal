import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class CeilingCurrencyMismatch extends Schema.TaggedError<CeilingCurrencyMismatch>()(
  "CeilingCurrencyMismatch",
  {
    ...errorEnvelope,
    accountCurrency: Schema.String.annotateKey({
      description:
        "The ad account's currency, an ISO 4217 code in capitals (`EUR`), which the ceiling must be in.",
    }),
  },
  {
    description:
      "The ceiling is in another currency than the ad account's (`accountCurrency`): nothing was changed.",
    httpApiStatus: 422,
  }
) {}
