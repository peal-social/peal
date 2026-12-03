import * as Schema from "effect/Schema";

/**
 * A boost's id, chosen by whoever asks for it (the server makes one per
 * request, from the caller's idempotency key): the same id answers the same
 * boost, never another. Its network objects are named after it
 * (`Peal boost <id>`), so a request whose answer was lost is found again.
 */
export const BoostId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u)).pipe(
  Schema.brand("BoostId"),
);
export type BoostId = typeof BoostId.Type;

/** The name every object of a boost carries at its network. It names nothing of the post. */
export const networkNameOf = (boostId: BoostId): string => `Peal boost ${boostId}`;
