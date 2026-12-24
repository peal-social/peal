import * as Domain from "@alchemy.run/domain";
import { MediaAssetId } from "@peal/shared/Ids";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import type { CurrentActor } from "../shared/CurrentActor.context.ts";

/** A post names a media id that has no uploaded file in its workspace. */
export class MediaFileMissing extends Domain.Rejection("MediaFileMissing", {
  mediaId: MediaAssetId,
  reason: Schema.String,
}) {}

/** Storage didn't answer, so nobody can tell yet whether the post's files are there. */
export class MediaCheckUnavailable extends Domain.Rejection(
  "MediaCheckUnavailable",
  { reason: Schema.String },
  { httpApiStatus: 503 },
) {}

/**
 * Lets a post name only files that are already uploaded. A media id always names the same file, so
 * what a reviewer reads later is what is published: no file can appear in a post after its approval.
 */
export class StoredMedia extends RpcMiddleware.Service<StoredMedia, { requires: CurrentActor }>()(
  "Peal/StoredMedia",
  { error: Schema.Union([MediaFileMissing, MediaCheckUnavailable]) },
) {}
