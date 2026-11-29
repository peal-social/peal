import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { Int64Schema } from "./int64.ts";

export class SpendCeilingExceeded extends Schema.TaggedError<SpendCeilingExceeded>()(
  "SpendCeilingExceeded",
  {
    ...errorEnvelope,
    ceiling: Int64Schema.annotateKey({
      description: "The monthly ceiling, in minor units of `currency`.",
    }),
    committed: Int64Schema.annotateKey({
      description:
        "What the account's boosts already commit in the fullest calendar month the run touches, in minor units of `currency`.",
    }),
    currency: Schema.String.annotateKey({
      description:
        "The ad account's currency, an ISO 4217 code in capitals (`EUR`), in which the amounts are counted.",
    }),
    requested: Int64Schema.annotateKey({
      description: "What this boost would add, in minor units of `currency`.",
    }),
  },
  {
    description:
      "The boost would pass the monthly ceiling an owner set for the ad account: its boosts already commit `committed` in the fullest calendar month the run touches, this one would add `requested`, and the ceiling is `ceiling`, all in minor units of `currency`. Nothing was reserved or sent. An owner raises the ceiling in the web app, or the boost is made smaller; Peal never raises a ceiling on its own.",
    httpApiStatus: 409,
  }
) {}
