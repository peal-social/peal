import { Schema } from "effect";

export const MediaContentTypeSchema = Schema.Literals([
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
]).annotate({
  description:
    "A file's content type, among those Peal stores: GIF, JPEG, PNG and WebP images, MP4 and QuickTime videos, PDF documents, and MP3, M4A and WAV audio.",
  identifier: "MediaContentType",
});

export type MediaContentType = typeof MediaContentTypeSchema.Type;
