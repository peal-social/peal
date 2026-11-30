import type { Permission } from "peal-domain-shared/Permission";

/** See a workspace's accounts: the list and each account's details. */
export const readSocialAccounts: Permission = "social-accounts:read";

/**
 * Connect, reconnect, rename, turn off and on, and disconnect a workspace's
 * accounts, and start their sign-ins. The old server's `channel:connect`.
 */
export const connectSocialAccounts: Permission = "social-accounts:connect";
