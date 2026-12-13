import { Digest, Mac } from "effect/crypto";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

// The hashing, signing and randomness the platform code needs, on
// `effect/crypto` over `globalThis.crypto`. Each gives the same bytes the
// node functions it replaced gave: a state, a PKCE challenge, a webhook
// signature still reads the same on the other side.

const encoder = new TextEncoder();

const bytesOf = (data: string | Uint8Array): Uint8Array =>
  Predicate.isString(data) ? encoder.encode(data) : data;

/** `size` secure random bytes, drawn now, for code that stays synchronous. */
export const randomBytesNow = (size: number): Uint8Array => SecureRandom.randomBytesUnsafe(size);

/** `size` secure random bytes as base64url (no padding): a state, a nonce, a PKCE verifier. */
export const randomBase64Url = (size: number): string => Base64Url.encode(randomBytesNow(size));

/** `size` secure random bytes as lowercase hex: a multipart boundary. */
export const randomHex = (size: number): string => Hex.encode(randomBytesNow(size));

/** The SHA-256 of a text (UTF-8) or of bytes. */
export const sha256 = (data: string | Uint8Array): Effect.Effect<Uint8Array> =>
  Effect.flatMap(Digest.Digest, (digest) => digest.digest(Digest.sha256, bytesOf(data))).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );

/** The SHA-256 of a text, as lowercase hex. */
export const sha256Hex = (data: string | Uint8Array): Effect.Effect<string> =>
  Effect.map(sha256(data), Hex.encode);

/** The SHA-256 of a text, as base64url (no padding): a PKCE challenge, a token's `ath`. */
export const sha256Base64Url = (data: string | Uint8Array): Effect.Effect<string> =>
  Effect.map(sha256(data), Base64Url.encode);

const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/**
 * The HMAC-SHA-256 of `data` under `key`. An empty key signs as a single
 * zero byte: HMAC pads every key with zeros to the block size, so both give
 * the same tag, the one node gave for an empty key.
 */
export const hmacSha256 = (
  key: string | Uint8Array,
  data: string | Uint8Array,
): Effect.Effect<Uint8Array> => {
  const keyBytes = bytesOf(key);
  return Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    const macKey = yield* Mac.key(
      Mac.hmacSha256,
      keyBytes.length === 0 ? new Uint8Array(1) : keyBytes,
    );
    return yield* mac.sign(macKey, bytesOf(data));
  }).pipe(Effect.provide(macLayer), Effect.orDie);
};

/** The HMAC-SHA-256 of `data` under `key`, as lowercase hex. */
export const hmacSha256Hex = (
  key: string | Uint8Array,
  data: string | Uint8Array,
): Effect.Effect<string> => Effect.map(hmacSha256(key, data), Hex.encode);
