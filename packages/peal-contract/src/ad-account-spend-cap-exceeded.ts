import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { Int64Schema } from "./int64.ts";

export class AdAccountSpendCapExceeded extends Schema.TaggedError<AdAccountSpendCapExceeded>()(
  "AdAccountSpendCapExceeded",
  {
    ...errorEnvelope,
    currency: Schema.String.annotateKey({
      description:
        "The ad account's currency, an ISO 4217 code in capitals (`EUR`), in which `requested` and `room` are counted.",
    }),
    requested: Int64Schema.annotateKey({
      description: "What the boost would commit, in minor units of `currency`.",
    }),
    room: Int64Schema.annotateKey({
      description:
        "What the account's spend cap leaves once its boosts are counted, in minor units of `currency`.",
    }),
  },
  {
    description:
      "The ad account's own spend cap, set at its network, leaves `room` once what its boosts already commit is taken off, and the boost would commit `requested`, in minor units of `currency`. Nothing was reserved or sent. The cap is raised at the network, never by Peal.",
    httpApiStatus: 409,
  }
) {}
