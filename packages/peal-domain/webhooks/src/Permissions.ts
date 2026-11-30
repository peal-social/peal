import type { Permission } from "peal-domain-shared/Permission";

/** See a workspace's endpoints and their delivery log. The old server's `webhook:read`. */
export const readWebhooks: Permission = "webhooks:read";

/**
 * Create, change, delete and rotate the secret of a workspace's endpoints,
 * send them a test event and resend deliveries. The old `webhook:manage`.
 */
export const manageWebhooks: Permission = "webhooks:manage";
