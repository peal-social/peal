import type { Grants } from "peal-domain-shared/Grants";
import { connectAccounts, readAccounts } from "./Permissions.ts";

/**
 * What each role holds of this model's permissions, as the former server's
 * roles held `channel:read` and `channel:connect`.
 */
export const grants: Grants = {
  owner: [readAccounts, connectAccounts],
  admin: [readAccounts, connectAccounts],
  editor: [readAccounts],
  contributor: [readAccounts],
  viewer: [readAccounts],
};
