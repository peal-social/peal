import * as Result from "effect/Result";

const xmlEncodingPattern = /^<\?xml[^>]*encoding\s*=\s*["'](?<label>[\w.:-]+)["']/u;

type Encoding = NonNullable<ConstructorParameters<typeof TextDecoder>[0]>;

// The encodings a feed's XML declaration may name that Peal reads, by the
// label it gives: UTF-8 nearly always, Latin-1 or UTF-16 now and then.
const encodings = new Map<string, Encoding>([
  ["iso-8859-1", "iso-8859-1"],
  ["iso-8859-15", "iso-8859-15"],
  ["latin1", "iso-8859-1"],
  ["us-ascii", "windows-1252"],
  ["utf-16", "utf-16le"],
  ["utf-16be", "utf-16be"],
  ["utf-16le", "utf-16le"],
  ["utf-8", "utf-8"],
  ["windows-1252", "windows-1252"],
]);

// The encoding a byte order mark names, if one.
const byteOrderMarkOf = (bytes: Uint8Array): Encoding | undefined => {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : undefined;
};

/**
 * A feed's body as text, in the encoding a byte order mark names, else its
 * XML declaration, else UTF-8; one the runtime does not know is read as
 * UTF-8. Never what the host's content type says.
 */
export const textOf = (bytes: Uint8Array): string => {
  const declared = xmlEncodingPattern
    .exec(new TextDecoder("utf-8").decode(bytes.subarray(0, 200)))
    ?.groups?.["label"]?.toLowerCase();
  const encoding = byteOrderMarkOf(bytes) ?? encodings.get(declared ?? "utf-8") ?? "utf-8";
  return Result.try(() => new TextDecoder(encoding)).pipe(
    Result.getOrElse(() => new TextDecoder("utf-8")),
    (decoder) => decoder.decode(bytes),
  );
};
