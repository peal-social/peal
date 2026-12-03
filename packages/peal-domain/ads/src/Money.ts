import * as Schema from "effect/Schema";

/** An ISO 4217 currency code as ad networks write them: `EUR`, `USD`. */
export const Currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)).pipe(
  Schema.brand("Currency"),
);
export type Currency = typeof Currency.Type;

/** The largest amount kept, in minor units: no budget comes near. */
export const maxAmount = 1_000_000_000_000;

/**
 * An amount in its currency's minor units as the network counts them (cents
 * for EUR and USD, yen for JPY): a whole number, never a fraction, so no sum
 * ever rounds.
 */
export const Amount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxAmount }));
export type Amount = typeof Amount.Type;

/**
 * Money: an amount in the minor units of its currency. Amounts of two
 * currencies are never added, compared or converted: a rule that meets two
 * refuses.
 */
export const Money = Schema.Struct({ amount: Amount, currency: Currency });
export type Money = typeof Money.Type;
