import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class RecyclingRuleEnded extends Schema.TaggedError<RecyclingRuleEnded>()(
  "RecyclingRuleEnded",
  {
    ...errorEnvelope,
    reason: Schema.String.annotateKey({
      description:
        "Why the rule ended: `completed`, `stopped`, `sourceGone`, `starterGone`, `noChannels`, `contentRejected`, `planLimit`, `queueGone`, `queueFull` or `sourceWithdrawn`.",
    }),
  },
  {
    description:
      "The rule ended (`reason`) and changes no more. Resume it when it ended for a reason that can be put right (`planLimit`, `contentRejected`, `noChannels`, `queueFull`, `sourceWithdrawn`); start a new rule from the post otherwise.",
    httpApiStatus: 409,
  }
) {}
