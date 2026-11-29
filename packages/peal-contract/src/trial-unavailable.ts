import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TrialUnavailable extends Schema.TaggedError<TrialUnavailable>()(
  "TrialUnavailable",
  {
    ...errorEnvelope,
    reason: Schema.Literals(["used", "notOffered"]).annotateKey({
      description:
        "`used`: the workspace or the account had a trial or a subscription before. `notOffered`: the plan or interval asked is not the trial's.",
    }),
  },
  {
    description:
      "No trial for this workspace: `used` when the workspace or the account had a trial or a subscription before, `notOffered` for another plan or interval than the trial's. Nothing was ordered.",
    httpApiStatus: 409,
  }
) {}
