import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { ExpireHold, HoldExpired } from "./ExpireHold.command.ts";
import {
  Identifiers,
  Identity,
  Payments,
  accountSubject,
  identitySubject,
} from "./Identification.ts";
import { HoldPlaced, PlaceHold, SealedUnderAnotherKey } from "./PlaceHold.command.ts";
import { HoldTrimmed, TrimHold } from "./TrimHold.command.ts";

const Held = Schema.TaggedStruct("Held", {
  closedAt: Schema.DateTimeUtc,
  identity: Identity,
  /** Null once the first year is over. */
  identifiers: Schema.NullOr(Identifiers),
  /** Null once the first year is over. */
  payments: Schema.NullOr(Payments),
  expired: Schema.Boolean,
});
type Held = typeof Held.Type;

export const HoldState = Schema.Union([Schema.TaggedStruct("Absent", {}), Held]);
export type HoldState = typeof HoldState.Type;

const whileHeld = (s: HoldState, f: (held: Held) => Held): HoldState =>
  s._tag === "Held" ? f(s) : s;

/**
 * What a closed account left for the law, keyed by the account: a copy that
 * outlives it on purpose. Its name and email address are kept 5 years from
 * its closing, its sign-in identifiers and payment references 1 year, each
 * sealed under keys of the hold's own, which its deadlines shred. Nobody
 * reads it but the answer to an authority's request.
 */
export class Hold extends Domain.Aggregate(
  "Hold",
  {
    id: UserId,
    state: HoldState,
    initial: { _tag: "Absent" },
    commands: [PlaceHold, TrimHold, ExpireHold],
    keyOf: (command) => command.userId,
    decide: {
      PlaceHold: (s, cmd) => {
        if (cmd.identity.subject !== identitySubject(cmd.userId))
          return SealedUnderAnotherKey.make({ field: "identity" });
        if (cmd.identifiers.subject !== accountSubject(cmd.userId)) {
          return SealedUnderAnotherKey.make({ field: "identifiers" });
        }
        if (cmd.payments.subject !== accountSubject(cmd.userId))
          return SealedUnderAnotherKey.make({ field: "payments" });
        // Held already: a closure run again keeps the first, and its terms.
        return s._tag === "Held"
          ? []
          : [
              HoldPlaced.make({
                closedAt: cmd.closedAt,
                identity: cmd.identity,
                identifiers: cmd.identifiers,
                payments: cmd.payments,
              }),
            ];
      },
      TrimHold: (s) =>
        s._tag === "Held" && (s.identifiers !== null || s.payments !== null)
          ? [HoldTrimmed.make()]
          : [],
      ExpireHold: (s) => (s._tag === "Held" && !s.expired ? [HoldExpired.make()] : []),
    },
    evolve: {
      HoldPlaced: (_, e) => ({
        _tag: "Held" as const,
        closedAt: e.closedAt,
        identity: e.identity,
        identifiers: e.identifiers,
        payments: e.payments,
        expired: false,
      }),
      HoldTrimmed: (s) => whileHeld(s, (held) => ({ ...held, identifiers: null, payments: null })),
      HoldExpired: (s) => whileHeld(s, (held) => ({ ...held, expired: true })),
    },
    transitions: {
      /** Everything a hold keeps is sealed under its own keys, so its deadlines, and nothing else, end it. */
      SealedUnderItsOwnKeys: ({ command, after }) =>
        after._tag !== "Held" ||
        (after.identity.subject === identitySubject(command.userId) &&
          (after.identifiers === null ||
            after.identifiers.subject === accountSubject(command.userId)) &&
          (after.payments === null || after.payments.subject === accountSubject(command.userId))),
    },
  },
  {
    description:
      "What a closed account left for the law: who held it, how it signed in and how it paid.",
  },
) {}
