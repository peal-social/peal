import { Schema } from "effect";

export const RejectionReasonSchema = Schema.Literals([
  "sizeMismatch",
  "typeMismatch",
]).annotate({
  description:
    "Why a stored file was refused: `sizeMismatch`, its size is not the declared size; `typeMismatch`, it is not of the declared type.",
  identifier: "RejectionReason",
});

export type RejectionReason = typeof RejectionReasonSchema.Type;

export const ProbeStateSchema = Schema.Literals([
  "pending",
  "unavailable",
  "unreadable",
  "timedOut",
  "tooLarge",
  "toolFailed",
  "tooManyPages",
]).annotate({
  description:
    "Why an uploaded file is not ready yet. `pending`: it has not been probed yet. `unavailable`: the server has no probe for its kind (a video, on a server without ffprobe); it stays uploaded until a server with the probe completes it again. `unreadable`: the file is damaged, or in another format. `timedOut`: reading it took too long. `toolFailed`: the probing program failed. `tooLarge`: the store served more bytes than declared. `tooManyPages`: a document of more than 300 pages, which no platform shows. Completing the upload again probes the file again, but for `tooLarge`, `tooManyPages` and an `unreadable` image or document, which only a new upload fixes.",
  identifier: "ProbeState",
});

export type ProbeState = typeof ProbeStateSchema.Type;

export const MediaStatusSchema = Schema.Union([
  Schema.TaggedStruct("pending", {}),
  Schema.TaggedStruct("uploaded", {
    probe: ProbeStateSchema.annotateKey({
      description: "Why the file is not ready yet.",
    }),
  }),
  Schema.TaggedStruct("ready", {}),
  Schema.TaggedStruct("rejected", {
    reason: RejectionReasonSchema.annotateKey({
      description: "Why the stored file was refused.",
    }),
  }),
]).annotate({
  description:
    "Where a media is in its life. `pending`: waiting for the client to upload the file. `uploaded`: stored with the declared size and type, not probed yet (`probe` says why). `ready`: probed, and usable in posts. `rejected`: the stored file was not the declared one, and was deleted.",
  identifier: "MediaStatus",
});

export type MediaStatus = typeof MediaStatusSchema.Type;
