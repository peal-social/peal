import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RecipientKey } from "./Sender.ts";

/** How many acknowledgements one address is sent over `acknowledgementWindow`: the form never floods someone's mailbox. */
export const acknowledgementsPerDay = 5;

/** The span `acknowledgementsPerDay` counts over: the day before each one. */
export const acknowledgementWindowMillis = 24 * 60 * 60 * 1000;

/** An acknowledgement to the address may leave: `claim` names it (`<requestId>:<outcome>`). */
export class AcknowledgementClaimed extends Domain.Event("AcknowledgementClaimed", {
  claim: Schema.NonEmptyString,
  at: Schema.DateTimeUtc,
}) {}

/** The address was sent `acknowledgementsPerDay` already in the last day: this one is withheld, and its request left to staff when it needed its link. */
export class AcknowledgementsWithheld extends Domain.Rejection(
  "AcknowledgementsWithheld",
  {},
  {
    httpApiStatus: 429,
    description: "The address was sent as many acknowledgements as a day allows.",
  },
) {}

/**
 * Claim the sending of one acknowledgement to an address, by its keyed
 * pseudonym: at most `acknowledgementsPerDay` in any 24 hours, beside the
 * form's captcha and its limit per client address, as `main` counted them.
 * The same claim again is taken again, so a policy that runs twice sends
 * one email. Sent by the telling policy.
 */
export class ClaimAcknowledgement extends Domain.Command(
  "ClaimAcknowledgement",
  {
    input: { recipient: RecipientKey, claim: Schema.NonEmptyString },
    events: [AcknowledgementClaimed],
    rejects: [AcknowledgementsWithheld],
  },
  { description: "Claims one acknowledgement to an address, at most five a day. In process only." },
) {}
