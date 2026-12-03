import type { ContentType } from "peal-domain-media/Asset/Format";

/** How many of a file's first bytes tell its format, for the formats Peal stores. */
export const signatureLength = 12;

/**
 * The container a file's first bytes announce, whatever its name or the type
 * it was declared with. `iso` is the ISO media box (`ftyp`) that MP4,
 * QuickTime and M4A share: its brand does not say reliably which of them a
 * phone wrote, so the reader of the whole file judges.
 */
export type Container = "png" | "jpeg" | "gif" | "webp" | "pdf" | "iso" | "mp3" | "wav";

/** The content types each container may be declared as. */
const declarable: Readonly<Record<Container, ReadonlyArray<ContentType>>> = {
  png: ["image/png"],
  jpeg: ["image/jpeg"],
  gif: ["image/gif"],
  webp: ["image/webp"],
  pdf: ["application/pdf"],
  iso: ["video/mp4", "video/quicktime", "audio/mp4"],
  mp3: ["audio/mpeg"],
  wav: ["audio/wav"],
};

const ascii = (bytes: Uint8Array, from: number, to: number): string =>
  String.fromCodePoint(...bytes.subarray(from, to));

const startsWith = (bytes: Uint8Array, signature: ReadonlyArray<number>) =>
  signature.every((byte, index) => bytes[index] === byte);

const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const jpeg = [0xff, 0xd8, 0xff];

// Brands of still and animated images in the ISO box (HEIF, AVIF), which no
// video player takes.
const imageBrands: ReadonlySet<string> = new Set([
  "avif",
  "avis",
  "heic",
  "heim",
  "heis",
  "heix",
  "hevc",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);

// A PDF's header is within its first 1024 bytes, not always at the start;
// the first bytes read here are the signature's, so only a header at the
// start is known here, and the PDF reader looks further.
const pdfHeader = "%PDF-";

/** The container a file's first bytes announce; undefined for none Peal stores. */
export const containerOf = (bytes: Uint8Array): Container | undefined => {
  if (startsWith(bytes, png)) return "png";
  if (startsWith(bytes, jpeg)) return "jpeg";
  const six = ascii(bytes, 0, 6);
  if (six === "GIF87a" || six === "GIF89a") return "gif";
  if (ascii(bytes, 0, 4) === "RIFF") {
    const form = ascii(bytes, 8, 12);
    if (form === "WEBP") return "webp";
    if (form === "WAVE") return "wav";
    return undefined;
  }
  if (ascii(bytes, 0, 5) === pdfHeader) return "pdf";
  if (ascii(bytes, 4, 8) === "ftyp")
    return imageBrands.has(ascii(bytes, 8, 12)) ? undefined : "iso";
  // An MP3 starts with its tag (`ID3`) or straight with a frame's sync bits.
  if (ascii(bytes, 0, 3) === "ID3") return "mp3";
  const [first, second] = bytes;
  if (first === 0xff && second !== undefined && (second & 0xe0) === 0xe0) return "mp3";
  return undefined;
};

/**
 * Whether a file's first bytes agree with the type it was declared with. A
 * PDF may carry a few bytes before its header, so a declared PDF is left to
 * the PDF reader, which looks for its header in its first kilobyte.
 */
export const agrees = (declared: ContentType, bytes: Uint8Array): boolean => {
  if (declared === "application/pdf") return true;
  const container = containerOf(bytes);
  return container !== undefined && declarable[container].includes(declared);
};
