import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { Identifiers, Identity, Payments } from "./Identification.ts";

/**
 * A closed account's identification is held: who held it, how it signed in
 * and how it paid, from `closedAt`, the end of the contract the terms run
 * from.
 */
export class HoldPlaced extends Domain.Event("HoldPlaced", {
  closedAt: Schema.DateTimeUtc,
  identity: Identity,
  identifiers: Identifiers,
  payments: Payments,
}) {}

/**
 * A value was sealed under a key that is not this hold's own
 * (`identitySubject`, `accountSubject`): it would be shredded with something
 * else, too early or never.
 */
export class SealedUnderAnotherKey extends Domain.Rejection(
  "SealedUnderAnotherKey",
  { field: Schema.String },
  {
    httpApiStatus: 400,
    description: "A value was sealed under a key that is not this hold's own.",
  },
) {}

/**
 * Hold what the law has a host keep of an account being closed, before
 * anything of it is erased: its name and email address for 5 years, the
 * identifiers it signed in with and its payment references for 1. The
 * access model's closure sends it as its first step, keyed by the account,
 * so a closure run again, or replayed after a restore, holds once, as
 * closed at the first time. Each value is sealed under the hold's own keys.
 */
export class PlaceHold extends Domain.Command(
  "PlaceHold",
  {
    input: {
      /** The account being closed. */
      userId: UserId,
      /** When the account closed: the terms run from it. */
      closedAt: Schema.DateTimeUtc,
      /** Its name and email address, sealed for `identitySubject(userId)`. */
      identity: Identity,
      /** Each way it signed in, sealed for `accountSubject(userId)`. */
      identifiers: Identifiers,
      /** Its payment references, sealed for `accountSubject(userId)`. */
      payments: Payments,
    },
    events: [HoldPlaced],
    rejects: [SealedUnderAnotherKey],
  },
  {
    description:
      "Holds what the law has a host keep of an account being closed: its name and email address for 5 years, its sign-in identifiers and payment references for 1. Never a password, a session, a token or content. Sent once per account; a second time records nothing.",
  },
) {}
