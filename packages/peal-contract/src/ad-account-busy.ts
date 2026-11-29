import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AdAccountBusy extends Schema.TaggedError<AdAccountBusy>()(
  "AdAccountBusy",
  {
    ...errorEnvelope,
    boosts: Schema.Int.annotateKey({
      description:
        "How many boosts of the ad account run, may run or are being made, or, for a disconnection, are paused. Stop them first.",
    }),
  },
  {
    description:
      "The ad account has `boosts` boosts that run, may run or are being made, or, for a disconnection, are paused: they are stopped before the account is disconnected or its spending turned off, so nothing spends that Peal no longer follows.",
    httpApiStatus: 409,
  }
) {}
