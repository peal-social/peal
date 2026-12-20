import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Primitive keyset position encoded into an opaque base64url cursor. */
type PageEnd = { readonly [field: string]: number | string };

/** Builds a codec + encoder pair for opaque base64url JSON keyset cursors. */
export const pageCursor = <A extends PageEnd, I>(end: Schema.Codec<A, I>) => {
  const jsonCodec = Schema.fromJsonString(end);
  const encodeJson = Schema.encodeOption(jsonCodec);

  return {
    codec: Schema.StringFromBase64Url.pipe(Schema.decodeTo(jsonCodec)),
    encode: (value: A): string => Base64Url.encode(Option.getOrElse(encodeJson(value), () => "{}")),
  };
};
