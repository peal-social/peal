/** An uploaded file kept in this process's memory, on a server without S3 storage. */
export interface LocalMediaObject {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

const MAX_LOCAL_MEDIA_ENTRIES = 64;
export const MAX_LOCAL_MEDIA_WORKSPACE_BYTES = 256 * 1024 * 1024;
export const MAX_LOCAL_MEDIA_TOTAL_BYTES = 512 * 1024 * 1024;
/** Keyed `<workspaceId>/<mediaAssetId>`, oldest first. Neither id can hold a slash. */
const objects = new Map<string, LocalMediaObject>();

export const getLocalMedia = (
  workspaceId: string,
  mediaAssetId: string,
): LocalMediaObject | undefined => objects.get(`${workspaceId}/${mediaAssetId}`);

/** Drops the oldest files whose key starts with `prefix` until at most `maxBytes` are left. */
const dropOldest = (prefix: string, maxBytes: number): void => {
  const found = [...objects].filter(([key]) => key.startsWith(prefix));
  let size = found.reduce((total, [, { bytes }]) => total + bytes.byteLength, 0);
  for (const [key, { bytes }] of found) {
    if (size <= maxBytes) {
      return;
    }
    objects.delete(key);
    size -= bytes.byteLength;
  }
};

/** Keeps a file, in place of the workspace's oldest ones, then anyone's, when there is no room. */
export const putLocalMedia = ({
  workspaceId,
  mediaAssetId,
  entry,
}: {
  readonly workspaceId: string;
  readonly mediaAssetId: string;
  readonly entry: LocalMediaObject;
}): void => {
  const { byteLength } = entry.bytes;
  dropOldest(`${workspaceId}/`, MAX_LOCAL_MEDIA_WORKSPACE_BYTES - byteLength);
  dropOldest("", MAX_LOCAL_MEDIA_TOTAL_BYTES - byteLength);
  if (objects.size >= MAX_LOCAL_MEDIA_ENTRIES) {
    const oldestKey = objects.keys().next().value;

    if (oldestKey !== undefined) {
      objects.delete(oldestKey);
    }
  }

  objects.set(`${workspaceId}/${mediaAssetId}`, entry);
};

export const deleteLocalMedia = (workspaceId: string, mediaAssetId: string): void => {
  objects.delete(`${workspaceId}/${mediaAssetId}`);
};

export const deleteWorkspaceLocalMedia = (workspaceId: string): void => {
  for (const key of objects.keys()) {
    if (key.startsWith(`${workspaceId}/`)) {
      objects.delete(key);
    }
  }
};
