import * as Base64Url from "effect/encoding/Base64Url";
import * as Schema from "effect/Schema";

/** Where a page ended: numbers and strings only, which JSON holds as they are. */
type PageEnd = { readonly [field: string]: string | number };

/**
 * The cursor of a list's pages: where a page ended, as JSON in base64url.
 * `codec` reads one back (`Schema.decodeUnknownOption(codec)`: none for a
 * string that is no cursor of this order), `encode` writes one. A page end
 * holds numbers and strings only, so writing it cannot fail and needs no
 * decoding: the same JSON, in the same base64url, as `codec` encodes.
 */
export const pageCursor = <A extends PageEnd, I>(end: Schema.Codec<A, I>) => ({
  codec: Schema.StringFromBase64Url.pipe(Schema.decodeTo(Schema.fromJsonString(end))),
  encode: (value: A): string => Base64Url.encode(JSON.stringify(value)),
});
