import type { Grants } from "peal-domain-shared/Grants";
import type { Permission } from "peal-domain-shared/Permission";

/** Read a workspace's analytics: its posts' and social accounts' metrics and its summary. The short links model reads it too. */
export const readAnalytics: Permission = "analytics:read";

/** Every role reads its workspace's analytics, as on the old server. */
export const grants: Grants = {
  owner: [readAnalytics],
  admin: [readAnalytics],
  editor: [readAnalytics],
  contributor: [readAnalytics],
  viewer: [readAnalytics],
};
