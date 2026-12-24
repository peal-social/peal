/** An uploaded file kept in this process's memory, on a server without S3 storage. */
export interface LocalMediaObject {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

const MAX_LOCAL_MEDIA_ENTRIES = 64;
/** Keyed `<workspaceId>/<mediaAssetId>`. Neither id can hold a slash. */
const objects = new Map<string, LocalMediaObject>();

export const getLocalMedia = (
  workspaceId: string,
  mediaAssetId: string,
): LocalMediaObject | undefined => objects.get(`${workspaceId}/${mediaAssetId}`);

/** Keeps a file, in place of the oldest one when there is no room. */
export const putLocalMedia = (
  workspaceId: string,
  mediaAssetId: string,
  entry: LocalMediaObject,
): void => {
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
