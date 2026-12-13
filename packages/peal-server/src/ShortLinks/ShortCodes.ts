import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { codeLength, codeOf, type ShortCode } from "peal-domain-short-links/Link/Link.id";

/** Draws new short codes at random, so the use case never calls `crypto`. */
export class ShortCodes extends Context.Service<
  ShortCodes,
  { readonly draw: Effect.Effect<ShortCode> }
>()("ShortLinks/ShortCodes") {}

const drawFair: Effect.Effect<ShortCode> = Effect.suspend(() =>
  codeOf(SecureRandom.randomBytesUnsafe(codeLength * 2)).pipe(
    Effect.fromOption,
    Effect.catch(() => drawFair),
  ),
);

/** Secure random bytes, fair ones only, as today's `RandomShortCodes`. */
export const RandomShortCodes = Layer.succeed(ShortCodes, { draw: drawFair });
