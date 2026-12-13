import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

/**
 * SHA-256 and HMAC-SHA256 over Effect's WebCrypto digests, for code that
 * hashed with `node:crypto` before. Strings are hashed as UTF-8, as
 * `createHash().update(text)` did, so every digest keeps its bytes.
 */

const encoder = new TextEncoder();

/** SHA-256's block: 64 bytes. */
const sha256BlockBytes = 64;

const bytesOf = (data: string | Uint8Array) =>
  Predicate.isString(data) ? encoder.encode(data) : data;

const digestLayer = Digest.layerWebCrypto;
const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/** The SHA-256 of `data`. */
export const sha256 = (data: string | Uint8Array): Effect.Effect<Uint8Array> =>
  Effect.flatMap(Digest.Digest, (digest) => digest.digest(Digest.sha256, bytesOf(data))).pipe(
    Effect.provide(digestLayer),
  );

/** The SHA-256 of `data`, as lowercase hex. */
export const sha256Hex = (data: string | Uint8Array): Effect.Effect<string> =>
  Effect.map(sha256(data), Hex.encode);

/** The SHA-256 of `data`, as unpadded base64url. */
export const sha256Base64Url = (data: string | Uint8Array): Effect.Effect<string> =>
  Effect.map(sha256(data), Base64Url.encode);

/**
 * The HMAC-SHA256 of `data` under `key`. WebCrypto refuses an empty key;
 * HMAC pads a short key with zeros to the hash's block, so an empty key
 * is given as a block of zeros, which signs the same bytes.
 */
export const hmacSha256 = (
  key: string | Uint8Array,
  data: string | Uint8Array,
): Effect.Effect<Uint8Array> =>
  Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    const keyBytes = bytesOf(key);
    const macKey = yield* Mac.key(
      Mac.hmacSha256,
      keyBytes.length === 0 ? new Uint8Array(sha256BlockBytes) : keyBytes,
    );
    return yield* mac.sign(macKey, bytesOf(data));
  }).pipe(Effect.orDie, Effect.provide(macLayer));

/** The HMAC-SHA256 of `data` under `key`, as lowercase hex. */
export const hmacSha256Hex = (
  key: string | Uint8Array,
  data: string | Uint8Array,
): Effect.Effect<string> => Effect.map(hmacSha256(key, data), Hex.encode);

/** Compares two byte strings in constant time; other lengths are unequal. */
export const timingSafeEqual = Mac.timingSafeEqual;
