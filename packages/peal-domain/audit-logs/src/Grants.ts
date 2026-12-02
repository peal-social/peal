import type { Grants } from "peal-domain-shared/Grants";

/** Read the workspace's audit logs (`List`). */
export const readAuditLogs = "audit-logs:read";

/** What each role holds of this model's permissions: the logs are the owners'. */
export const grants: Grants = {
  owner: [readAuditLogs],
};
