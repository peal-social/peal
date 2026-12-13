import * as Schema from "effect/Schema";

// The media model keeps the same list: a model never imports another.

/** A file's content type, among those Peal stores. */
export const MediaType = Schema.Literals([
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
export type MediaType = typeof MediaType.Type;

/** What a file is to the platforms: an image, a video, a document shown page by page, or audio. */
export type MediaKind = "image" | "video" | "document" | "audio";

export const kindOf = (type: MediaType): MediaKind => {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type === "application/pdf") return "document";
  return "audio";
};
