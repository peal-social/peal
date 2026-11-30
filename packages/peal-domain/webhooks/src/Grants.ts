import type { Grants } from "peal-domain-shared/Grants";
import { manageWebhooks, readWebhooks } from "./Permissions.ts";

/**
 * What each role holds of this model's permissions. Owners and admins
 * manage webhooks, as the old server's roles did; editors read them.
 */
export const grants: Grants = {
  owner: [readWebhooks, manageWebhooks],
  admin: [readWebhooks, manageWebhooks],
  editor: [readWebhooks],
};
