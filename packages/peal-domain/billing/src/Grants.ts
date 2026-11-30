import type { Grants } from "peal-domain-shared/Grants";
import type { Permission } from "peal-domain-shared/Permission";

/** See where the paying workspace's customer stands and its usage of each month. */
export const readBilling: Permission = "billing:read";

/** Set the paying workspace's spend caps. */
export const manageBilling: Permission = "billing:manage";

/** What each role holds of this model's permissions, as the former server's roles gave them. */
export const grants: Grants = {
  owner: [readBilling, manageBilling],
  admin: [readBilling, manageBilling],
};
