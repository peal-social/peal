import * as Schema from "effect/Schema";

/**
 * Which of an account's token sets a fact is about. The `Tokens` store
 * numbers each set it saves for an account, from 1 and always upwards, a
 * sign-in's and a renewal's alike; the account records the number of the
 * set in force. A fact about an older set (a renewal that lost a race with
 * a sign-in, a refusal of a token replaced meanwhile) changes nothing.
 */
export const Generation = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
export type Generation = typeof Generation.Type;
