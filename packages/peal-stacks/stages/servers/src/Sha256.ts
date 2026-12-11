import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";

const encoder = new TextEncoder();

/** The SHA-256 of `text`, as UTF-8, in lowercase hex: the digest `createHash("sha256")` gave. */
export const sha256Hex = (text: string): Effect.Effect<string> =>
  Effect.flatMap(Digest.Digest, (digest) =>
    digest.digestHex(Digest.sha256, encoder.encode(text)),
  ).pipe(Effect.provide(Digest.layerWebCrypto));
