import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export const InboxActionUnavailableReasonSchema = Schema.Literal(
  "windowClosed"
).annotate({
  description:
    "Why an inbox action is unavailable, where the standing does not say it all. `windowClosed`: a direct message past the time its platform takes an answer.",
  identifier: "InboxActionUnavailableReason",
});

export type InboxActionUnavailableReason =
  typeof InboxActionUnavailableReasonSchema.Type;

export class InboxActionUnavailable extends Schema.TaggedError<InboxActionUnavailable>()(
  "InboxActionUnavailable",
  {
    ...errorEnvelope,
    ability: Schema.String.annotateKey({
      description:
        "The action asked: `read`, `reply`, `withdraw`, `like`, `hide`, `delete` or `privateReply`; `read` or `send` for a direct message.",
    }),
    closedAt: Schema.optionalKey(InstantSchema).annotateKey({
      description:
        "When the platform's answer window shut, in UTC (ISO 8601); present only with `reason` `windowClosed`.",
    }),
    reason: Schema.optionalKey(InboxActionUnavailableReasonSchema).annotateKey({
      description:
        "Why, when `standing` does not say it all: `windowClosed` for a direct message past the time the platform takes an answer (24 hours after the person's last message on Messenger and Instagram).",
    }),
    standing: Schema.Literals(["reconnect", "unsupported"]).annotateKey({
      description:
        "`unsupported`: the platform does not offer the action to the account. `reconnect`: the account must be connected again to allow it.",
    }),
  },
  {
    description:
      "The channel cannot do this: its platform does not offer it to the account (`unsupported`), or the account must be connected again to allow it (`reconnect`). Nothing was asked of the platform. A direct message past the time its platform takes an answer is `unsupported` with `reason` `windowClosed` and `closedAt`, when the window shut.",
    httpApiStatus: 409,
  }
) {}
