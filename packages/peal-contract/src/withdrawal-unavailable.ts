import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class WithdrawalUnavailable extends Schema.TaggedError<WithdrawalUnavailable>()(
  "WithdrawalUnavailable",
  {
    ...errorEnvelope,
    reason: Schema.Literals([
      "notSubscribed",
      "expired",
      "business",
    ]).annotateKey({
      description:
        "`notSubscribed`: no running subscription can be withdrawn from. `expired`: its 14 days are over. `business`: the customer buys as a business, with a verified VAT number.",
    }),
  },
  {
    description:
      "The subscription cannot be withdrawn from: `notSubscribed` without a running subscription, `expired` once its 14 days are over, `business` for a customer with a verified VAT number. Nothing was changed.",
    httpApiStatus: 409,
  }
) {}
