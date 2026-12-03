import * as Schema from "effect/Schema";

const mebibyte = 1024 * 1024;
const gibibyte = 1024 * mebibyte;

/** What a file is, which decides its limits, how it is probed and where it may go. */
export const Kind = Schema.Literals(["image", "video", "document", "audio"]);
export type Kind = typeof Kind.Type;

/**
 * The content types Peal stores, as browsers and S3 name them. Each image
 * and video type is taken by at least two of the platforms Peal publishes
 * to, so a stored file can go out without being converted. A PDF is the one
 * document; audio is for the assistant's narration and transcripts, and
 * never goes to a platform. Persisted values: add, never rename.
 */
export const ContentType = Schema.Literals([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "application/pdf",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
]);
export type ContentType = typeof ContentType.Type;

/** Each content type's kind, and the extension its key ends with. */
export const formats = {
  "image/gif": { kind: "image", extension: "gif" },
  "image/jpeg": { kind: "image", extension: "jpg" },
  "image/png": { kind: "image", extension: "png" },
  "image/webp": { kind: "image", extension: "webp" },
  "video/mp4": { kind: "video", extension: "mp4" },
  "video/quicktime": { kind: "video", extension: "mov" },
  "application/pdf": { kind: "document", extension: "pdf" },
  "audio/mpeg": { kind: "audio", extension: "mp3" },
  "audio/mp4": { kind: "audio", extension: "m4a" },
  "audio/wav": { kind: "audio", extension: "wav" },
} as const satisfies Readonly<
  Record<ContentType, { readonly kind: Kind; readonly extension: string }>
>;

/**
 * The largest file Peal stores, per kind: the largest any platform it
 * publishes to documents, so nothing a platform could take is refused here.
 * Each platform's own limit is checked when a post is scheduled.
 */
export const maxByteSize = {
  image: 16 * mebibyte,
  video: gibibyte,
  document: 100 * mebibyte,
  audio: 100 * mebibyte,
} as const satisfies Readonly<Record<Kind, number>>;

/** The most pages a document may have: what the one platform that shows documents takes. */
export const maxPages = 300;

/** A file's size in bytes: a whole number, at least 1. */
export const ByteSize = Schema.Int.check(Schema.isGreaterThan(0));
export type ByteSize = typeof ByteSize.Type;

const isContentType = Schema.is(ContentType);

/**
 * The accepted content type a client named, compared lowercase and without
 * parameters (`; charset=…`); undefined when Peal does not store it.
 */
export const contentTypeOf = (named: string): ContentType | undefined => {
  const bare = (named.split(";").at(0) ?? "").trim().toLowerCase();
  return isContentType(bare) ? bare : undefined;
};

export const kindOf = (contentType: ContentType): Kind => formats[contentType].kind;
