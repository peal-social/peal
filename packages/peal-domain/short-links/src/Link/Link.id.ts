import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// From packages/peal-server/src/shortlinks/domain/short-code.ts; `codeOf`
// draws its characters differently (see below).

/** How many characters a short link's code has. */
export const codeLength = 7;

/** The characters a code is made of: digits, then ASCII letters. */
export const codeAlphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * A short link's code: `codeLength` characters of `codeAlphabet`, about 41
 * bits. Not a secret: it is in every post that holds it.
 */
export const ShortCode = Schema.String.check(
  Schema.isPattern(new RegExp(`^[0-9A-Za-z]{${codeLength}}$`, "u")),
).pipe(Schema.brand("ShortCode"));
export type ShortCode = typeof ShortCode.Type;

// A byte's low six bits are a number from 0 to 63, each as likely as the
// others. The two past the alphabet's end are skipped, so every character
// is as likely as the others. (The server's copy keeps bytes below 248 and
// takes the remainder, which is as fair; a mask needs no remainder.)
const sixBits = 0b11_1111;

/**
 * The code random bytes make, one character a byte, skipping bytes that
 * name no character; none when too few did.
 */
export const codeOf = (bytes: Uint8Array): Option.Option<ShortCode> => {
  const characters = bytes
    .values()
    .map((byte) => byte & sixBits)
    .filter((index) => index < codeAlphabet.length)
    .take(codeLength)
    .map((index) => codeAlphabet.charAt(index))
    .toArray();

  return characters.length === codeLength
    ? Option.some(ShortCode.make(characters.join("")))
    : Option.none();
};

/** Whether a string is a code at all. */
export const isShortCode = Schema.is(ShortCode);
