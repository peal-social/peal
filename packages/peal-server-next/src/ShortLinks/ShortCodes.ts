import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { codeLength, codeOf, type ShortCode } from "peal-domain-shortlinks/ShortLink/ShortLink.id";

/** Draws new short codes at random, so the use case never calls `crypto`. */
export class ShortCodes extends Context.Service<ShortCodes, { readonly draw: Effect.Effect<ShortCode> }>()(
  "ShortLinks/ShortCodes",
) {}

const drawFair: Effect.Effect<ShortCode> = Effect.suspend(() =>
  codeOf(crypto.getRandomValues(new Uint8Array(codeLength * 2))).pipe(
    Effect.fromOption,
    Effect.catch(() => drawFair),
  ),
);

/** Secure random bytes, fair ones only, as today's `RandomShortCodes`. */
export const RandomShortCodes = Layer.succeed(ShortCodes, { draw: drawFair });
