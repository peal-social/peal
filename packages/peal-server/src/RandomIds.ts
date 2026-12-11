import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";

/**
 * Effect's secure randomness over `globalThis.crypto`, the source
 * `crypto.randomUUID` drew from, without asking callers for a service.
 */
const secureRandom = SecureRandom.make(SecureRandom.randomBytesUnsafe);

/** A random UUID (version 4), drawn anew each time it runs. */
export const randomUuid: Effect.Effect<string> = secureRandom.uuidV4();

/** `size` random bytes, drawn anew each time it runs. */
export const randomBytes = (size: number): Effect.Effect<Uint8Array> =>
  secureRandom.randomBytes(size);

/** `size` random bytes as unpadded base64url, drawn anew each time it runs. */
export const randomBase64Url = (size: number): Effect.Effect<string> =>
  Effect.map(randomBytes(size), Base64Url.encode);

/** `size` random bytes as lowercase hex, drawn anew each time it runs. */
export const randomHex = (size: number): Effect.Effect<string> =>
  Effect.map(randomBytes(size), Hex.encode);
