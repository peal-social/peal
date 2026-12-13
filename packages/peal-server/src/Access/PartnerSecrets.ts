import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/encoding/Base64Url";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { partnerKeyPrefix, partnerStartLength } from "peal-domain-access/Partner/Scope";

// A partner key's secret, as the server draws it: `peal_partner_` and 32
// random bytes, base64url, shown once and never stored. The model keeps
// its SHA-256 (`digestOf` in `../Auth/Keys.ts`, shared with API keys, so
// no secret ever names two keys) and its first characters.

/** A new partner key's secret. */
export const drawPartnerSecret = Effect.sync(
  () => `${partnerKeyPrefix}${Encoding.encode(SecureRandom.randomBytesUnsafe(32))}`,
);

/** A new partner key's id, which the audit log names: not a secret. */
export const drawPartnerKeyId = Effect.sync(() =>
  KeyId.make(`key_p${Encoding.encode(SecureRandom.randomBytesUnsafe(12))}`),
);

/** The first characters kept in clear, to tell keys apart in a list. */
export const partnerStartOf = (secret: string) => secret.slice(0, partnerStartLength);

/** Whether a bearer value looks like a partner key. */
export const isPartnerKey = (value: string) => value.startsWith(partnerKeyPrefix);
