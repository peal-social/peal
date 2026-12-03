import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ByteSize, ContentType, type Kind, kindOf } from "./Format.ts";
import { Holder } from "./Holder.ts";
import { Key } from "./Key.ts";
import { Metadata } from "./Metadata.ts";
import { Plan } from "./Plan.ts";
import { AltText, FileName } from "./Text.ts";

/** The bucket's id for a multipart upload it opened. */
export const UploadId = Schema.NonEmptyString;

/** Why a file that reached the bucket was refused, and deleted. Persisted values. */
export const RejectionReason = Schema.Literals([
  /** The bucket holds another size than the client declared. */
  "sizeMismatch",
  /** The bucket, or the probe reading the bytes, found another format than declared. */
  "typeMismatch",
]);
export type RejectionReason = typeof RejectionReason.Type;

/** Why a probe could not read a stored file. Persisted values. */
export const ProbeFailure = Schema.Literals([
  /** No probe for the file's kind runs on this server. */
  "unavailable",
  /** Damaged, or not in a format the probe reads. */
  "unreadable",
  /** Reading it took longer than the probe allows. */
  "timedOut",
  /** The bucket served more bytes than Peal stores for the kind. */
  "tooLarge",
  /** The probing program could not run, or printed nothing it understands. */
  "toolFailed",
  /** A document of more pages than any platform shows. */
  "tooManyPages",
]);
export type ProbeFailure = typeof ProbeFailure.Type;

/** Where an uploaded file's probe stands: running (`pending`), or why it could not read the file. */
export const ProbeState = Schema.Union([Schema.Literal("pending"), ProbeFailure]);
export type ProbeState = typeof ProbeState.Type;

/** How many times in a row a video or audio file may read as unreadable before Peal stops trying. */
export const maxUnreadable = 3;

/**
 * Whether probing again cannot help: the file is too large or too long, an
 * image or a document is unreadable (their readers are Peal's own), or a
 * video or audio file read as unreadable `maxUnreadable` times in a row.
 */
export const isFinal = (kind: Kind, failure: ProbeFailure, unreadableReads: number): boolean =>
  failure === "tooLarge" ||
  failure === "tooManyPages" ||
  (failure === "unreadable" &&
    (kind === "image" || kind === "document" || unreadableReads >= maxUnreadable));

/** What a file is, from its creation: only its description and whether it was made by AI change. */
export const Facts = Schema.Struct({
  workspaceId: WorkspaceId,
  contentType: ContentType,
  byteSize: ByteSize,
  key: Key,
  fileName: Schema.NullOr(FileName),
  altText: Schema.NullOr(AltText),
  /**
   * Whether the file was made or changed by AI, as whoever declared or
   * marked it says: what the platforms' AI labels are offered from. Absent
   * on a file declared before Peal kept it, which reads as not.
   */
  aiGenerated: Schema.optionalKey(Schema.Boolean),
  createdAt: Schema.DateTimeUtc,
});
export type Facts = typeof Facts.Type;

/**
 * Where a file is in its life:
 *
 * | From     | To                                             |
 * | -------- | ---------------------------------------------- |
 * | Absent   | Pending                                        |
 * | Pending  | Pending (checking), Uploaded, Rejected, Expired, Deleted |
 * | Uploaded | Uploaded (probed again), Ready, Rejected, Deleted |
 * | Ready    | Ready (held, released), Deleted                |
 * | Rejected | Deleted                                        |
 *
 * Expired and Deleted are the end: their key in the bucket is cleared.
 */
export const AssetState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  /**
   * Recorded, its room taken, waiting for the client to send the bytes.
   * `checking` while the bucket is asked whether they arrived.
   */
  Schema.TaggedStruct("Pending", {
    facts: Facts,
    plan: Plan,
    uploadId: Schema.NullOr(UploadId),
    windowEndsAt: Schema.DateTimeUtc,
    checking: Schema.Boolean,
  }),
  /** Stored with the declared size and type; probed, or why not yet. */
  Schema.TaggedStruct("Uploaded", {
    facts: Facts,
    probe: ProbeState,
    /** Unreadable reads in a row. */
    unreadable: Schema.Int,
  }),
  /** Probed: usable in posts. */
  Schema.TaggedStruct("Ready", { facts: Facts, metadata: Metadata, holders: Schema.Array(Holder) }),
  /** The stored file was not the one declared, and was deleted. */
  Schema.TaggedStruct("Rejected", { facts: Facts, reason: RejectionReason }),
  /** Its bytes never arrived within the window. */
  Schema.TaggedStruct("Expired", { facts: Facts }),
  Schema.TaggedStruct("Deleted", { facts: Facts }),
]);
export type AssetState = typeof AssetState.Type;

/** A file a member can still see and act on: neither absent, expired nor deleted. */
export type Live = Extract<
  AssetState,
  { readonly _tag: "Pending" | "Uploaded" | "Ready" | "Rejected" }
>;

export const isLive = (s: AssetState): s is Live =>
  s._tag === "Pending" || s._tag === "Uploaded" || s._tag === "Ready" || s._tag === "Rejected";

/** The status a member reads. Persisted names of the public surfaces: add, never rename. */
export const Status = Schema.Literals(["pending", "checking", "uploaded", "ready", "rejected"]);
export type Status = typeof Status.Type;

export const statusOf = (s: Live): Status =>
  s._tag === "Pending"
    ? s.checking
      ? "checking"
      : "pending"
    : s._tag === "Uploaded"
      ? "uploaded"
      : s._tag === "Ready"
        ? "ready"
        : "rejected";

/** The bytes a file counts against its workspace's storage: none once refused, expired or deleted. */
export const countedBytes = (s: AssetState): number =>
  s._tag === "Pending" || s._tag === "Uploaded" || s._tag === "Ready" ? s.facts.byteSize : 0;

export const kindOfFacts = (facts: Facts): Kind => kindOf(facts.contentType);
