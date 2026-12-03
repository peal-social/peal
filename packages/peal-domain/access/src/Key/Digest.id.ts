import * as Schema from "effect/Schema";

/**
 * An API key's SHA-256, base64url without padding: all the model keeps of
 * its secret. The secret itself is shown once, by whoever issued it, and
 * never sent to the model.
 */
export const KeyDigest = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/u)).pipe(
  Schema.brand("KeyDigest"),
);
export type KeyDigest = typeof KeyDigest.Type;

/** What an API key starts with, so a key is recognised in a file or a log. */
export const keyPrefix = "peal_";

/** How many of the secret's first characters are kept in clear, to tell keys apart. */
export const startLength = 9;
