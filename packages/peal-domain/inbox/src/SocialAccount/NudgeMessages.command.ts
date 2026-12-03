import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** A platform's event brought the social account's next read of its messages forward. */
export class MessagesNudged extends Domain.Event("MessagesNudged", {
  nextReadAt: Schema.DateTimeUtc,
}) {}

/**
 * A platform said something changed in the social account's messages: read them
 * now, never before a hold the platform put on the social account. An event is a
 * nudge, never content: what is kept still comes from a read through the
 * gate. Sent by the server's platform events route, with the command id
 * `nudge:<socialAccountId>:<event's instant, to ten seconds>`. Never refused:
 * messages off, or a read already due, record nothing.
 */
export class NudgeMessages extends Domain.Command(
  "NudgeMessages",
  { input: { socialAccountId: SocialAccountId }, events: [MessagesNudged] },
  {
    description:
      "Brings a social account's next read of its messages forward, on a platform's event.",
  },
) {}
