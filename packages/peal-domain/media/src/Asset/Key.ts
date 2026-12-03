import * as Schema from "effect/Schema";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type ContentType, formats } from "./Format.ts";

/**
 * Where a file lives in the bucket, under the deployment's own prefix:
 * `media/<workspace id>/<asset id>.<extension>`. One folder per workspace, so
 * a workspace's files go together, and the extension that fetchers which
 * ignore the content type look for. A key never changes.
 */
export const Key = Schema.NonEmptyString.pipe(Schema.brand("MediaKey"));
export type Key = typeof Key.Type;

const safe = /^[A-Za-z\d][\w-]{0,127}$/u;

/**
 * Whether an id can name a file in the bucket: letters, digits, `-` and `_`,
 * at most 128, so a key never holds a `/` or a `.` it did not put there. The
 * client draws the id (a UUIDv7, as Peal's are), as it draws a command id.
 */
export const isKeySafe = (id: string): boolean => safe.test(id);

export const keyOf = (
  workspaceId: WorkspaceId,
  assetId: MediaAssetId,
  contentType: ContentType,
): Key => Key.make(`media/${workspaceId}/${assetId}.${formats[contentType].extension}`);
