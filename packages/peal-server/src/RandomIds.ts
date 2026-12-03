import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Effect from "effect/Effect";

/**
 * Effect's secure randomness over `globalThis.crypto`, the source
 * `crypto.randomUUID` drew from, without asking callers for a service.
 */
const secureRandom = SecureRandom.make(SecureRandom.randomBytesUnsafe);

/** A random UUID (version 4), drawn anew each time it runs. */
export const randomUuid: Effect.Effect<string> = secureRandom.uuidV4();
