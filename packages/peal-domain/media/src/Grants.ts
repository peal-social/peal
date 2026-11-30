import type { Grants } from "peal-domain-shared/Grants";
import type { Permission } from "peal-domain-shared/Permission";

/** See a workspace's files and what they count against its storage. */
export const readMedia: Permission = "media:read";

/** Declare, send and describe files. */
export const uploadMedia: Permission = "media:upload";

/** Delete files. */
export const deleteMedia: Permission = "media:delete";

/** What each role holds of this model's permissions, as the former server's roles gave them. */
export const grants: Grants = {
  owner: [readMedia, uploadMedia, deleteMedia],
  admin: [readMedia, uploadMedia, deleteMedia],
  editor: [readMedia, uploadMedia, deleteMedia],
  contributor: [readMedia, uploadMedia],
  viewer: [readMedia],
};
