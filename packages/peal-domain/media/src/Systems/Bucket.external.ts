import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentType } from "../Asset/Format.ts";
import { Key } from "../Asset/Key.ts";
import { Arrival } from "../Asset/RecordArrival.command.ts";
import { UploadId } from "../Asset/State.ts";

/**
 * The bucket's folder of this deployment is not this database's: another
 * database, a restored or promoted copy of this one, or one claimed by
 * nobody. Nothing is deleted: a database that does not own the folder could
 * delete files the owner's files are.
 */
export class FolderNotOwned extends Domain.Rejection(
  "FolderNotOwned",
  { reason: Schema.Literals(["foreign", "restored", "rewound", "unmarked", "contended"]) },
  { description: "The bucket's folder is not this database's, so nothing in it is deleted." },
) {}

/**
 * The S3-compatible bucket the files live in, as the model needs it. Every
 * change the model asks of it follows an event already recorded, so a call
 * that fails is made again by the policy that makes it, and each call is
 * safe to make twice. Keys are relative to the deployment's prefix, and the
 * adapter touches nothing but keys this model writes (`media/<workspace
 * id>/<asset id>.<extension>`).
 *
 * The calls that delete (`remove`, `abort`, `empty`) are made only while
 * the folder's owner marker agrees with this database's identity, its
 * Postgres cluster, its timeline and its epoch; otherwise they fail with
 * `FolderNotOwned` and delete nothing. That rule is the adapter's, since
 * only it sees the marker and the database: the model handles the refusal
 * by keeping the bytes.
 */
export class Bucket extends Domain.ExternalSystem(
  "Bucket",
  {
    /** Open a multipart upload for a key. Opening twice opens two: the model aborts the one it does not keep. */
    open: {
      args: { key: Key, contentType: ContentType },
      success: { uploadId: UploadId },
    },
    /**
     * What the bucket holds under a key, once the parts of `parts`, if
     * given, are joined: they are joined only when every planned part
     * arrived with its planned size; an upload already joined or aborted
     * leaves the object to tell.
     */
    inspect: {
      args: {
        key: Key,
        byteSize: Schema.Int,
        parts: Schema.NullOr(Schema.Struct({ uploadId: UploadId, partSize: Schema.Int })),
      },
      success: Arrival,
    },
    /** Delete the object under a key; nothing there is no error. */
    remove: {
      args: { key: Key },
      error: FolderNotOwned,
    },
    /** Abort a multipart upload and drop its parts; one already gone is no error. */
    abort: {
      args: { key: Key, uploadId: UploadId },
      error: FolderNotOwned,
    },
    /** Delete every object of a workspace's folder, in batches, until none is left. */
    empty: {
      args: { workspaceId: WorkspaceId },
      error: FolderNotOwned,
    },
  },
  { description: "The S3-compatible bucket the files live in." },
) {}
