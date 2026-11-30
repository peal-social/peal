import type { Grants } from "peal-domain-shared/Grants";
import { connectSocialAccounts, readSocialAccounts } from "./Permissions.ts";

/**
 * What each role holds of this model's permissions, as the former server's
 * roles held `channel:read` and `channel:connect`.
 */
export const grants: Grants = {
  owner: [readSocialAccounts, connectSocialAccounts],
  admin: [readSocialAccounts, connectSocialAccounts],
  editor: [readSocialAccounts],
  contributor: [readSocialAccounts],
  viewer: [readSocialAccounts],
};
