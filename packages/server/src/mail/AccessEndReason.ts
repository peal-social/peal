import { formatMailDate } from "@peal/emails";
import type * as DateTime from "effect/DateTime";

/** Why an account needs its owner to sign in again, in words that go in a mail. */
export const accessEndReason = (input: {
  readonly endsAt: DateTime.Utc;
  readonly isEnded: boolean;
  /** Peal tried to renew the access by itself and couldn't. */
  readonly renewalFailed?: boolean;
}): string =>
  [
    `Peal's access to this account ${input.isEnded ? "ended" : "ends"} on ${formatMailDate(input.endsAt)}.`,
    ...(input.renewalFailed === true ? ["Peal couldn't renew it."] : []),
  ].join(" ");
