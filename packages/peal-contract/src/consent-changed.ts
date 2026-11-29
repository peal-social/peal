import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ConsentChanged extends Schema.TaggedError<ConsentChanged>()(
  "ConsentChanged",
  {
    ...errorEnvelope,
    current: Schema.String.annotateKey({
      description:
        "The version of the order box's words the server records consent to now.",
    }),
    shown: Schema.optionalKey(Schema.String).annotateKey({
      description:
        "The version the order said it showed; absent when it named none.",
    }),
  },
  {
    description:
      "The order's `consentVersion`, the words of the box the member ticked, is not the server's (`current`), or the order names none (`shown` absent): the page is older than the words. Load it again, read the box, and order again. Nothing was ordered.",
    httpApiStatus: 409,
  }
) {}
