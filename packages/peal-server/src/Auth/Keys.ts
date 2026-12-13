import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/encoding/Base64Url";
import { KeyDigest, keyPrefix, startLength } from "peal-domain-access/Key/Digest.id";
import { KeyId } from "peal-domain-access/Key/Key.id";

/** How many random bytes a key's secret carries: 256 bits. */
const secretBytes = 32;

/** A new key's secret: `peal_` and 32 random bytes, base64url. Shown once, never stored. */
export const drawSecret = Effect.sync(
  () => `${keyPrefix}${Encoding.encode(SecureRandom.randomBytesUnsafe(secretBytes))}`,
);

/** A new key's id, which the audit log names: not a secret. */
export const drawKeyId = Effect.sync(() =>
  KeyId.make(`key_${Encoding.encode(SecureRandom.randomBytesUnsafe(12))}`),
);

/** The SHA-256 of a presented secret, base64url: what the model looks a key up by. */
export const digestOf = (secret: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))).pipe(
    Effect.map((hash) => KeyDigest.make(Encoding.encode(new Uint8Array(hash)))),
  );

/** The first characters kept in clear, to tell keys apart in a list. */
export const startOf = (secret: string) => secret.slice(0, startLength);

/** Whether a bearer value looks like one of Peal's API keys. */
export const isApiKey = (value: string) =>
  value.startsWith(keyPrefix) && !value.startsWith(`${keyPrefix}partner_`);
