import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import type { UserId } from "peal-domain-shared/User.id";

// What a closed account leaves, by the décret's categories (n° 2021-1362),
// each sealed: the model carries it and never reads it. Each hold seals
// under keys of its own, never under the person's: erasing the person
// shreds the person's key, and must leave these readable until their term.

/** The civil identity of whoever held the account (art. 2): the name and the email address they gave. */
export const Identity = Domain.Sealed(Schema.Struct({ name: Schema.String, email: Schema.String }));

/** One way the account signed in (art. 3): the provider, and the id it knew the account by. Never a password or what checks one. */
export const SignIn = Schema.Struct({
  provider: Schema.NonEmptyString,
  accountId: Schema.NonEmptyString,
});
export type SignIn = typeof SignIn.Type;

/** Each way the account signed in. */
export const Identifiers = SignIn.pipe(Schema.Array, Domain.Sealed);

/**
 * The references of its payments (art. 4): the payment provider's customer
 * ids of the account and of the workspaces its closure deleted, which find
 * each payment there.
 */
export const Payments = Schema.NonEmptyString.pipe(Schema.Array, Domain.Sealed);

/** The key the identity of a closed account is sealed under: shredded after 5 years. */
export const identitySubject = (userId: UserId | string): string => `legal-hold.${userId}.identity`;

/** The key its sign-in identifiers and payment references are sealed under: shredded after 1 year. */
export const accountSubject = (userId: UserId | string): string => `legal-hold.${userId}.account`;
