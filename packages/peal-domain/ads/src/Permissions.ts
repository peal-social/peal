import type { Grants } from "peal-domain-shared/Grants";
import type { Permission } from "peal-domain-shared/Permission";

// The old server's names, unchanged.

/** See the workspace's ad accounts, what was read of them, and its boosts. */
export const readAds: Permission = "ads:read";

/** Connect and disconnect ad accounts. Only a person in their own session signs in to a network. */
export const manageAds: Permission = "ads:manage";

/** Boost a published post, within the ceiling an owner allowed; pause, resume and stop a boost. */
export const spendAds: Permission = "ads:spend";

/** Allow an ad account to spend, set its monthly ceiling, or stop it: owners, in person. */
export const authorizeAds: Permission = "ads:authorize";

/**
 * Permissions no key and no application ever holds: an owner allows money
 * to be spent only in person.
 */
export const personOnly: ReadonlyArray<string> = [authorizeAds];

/** What each role holds of this model's permissions. */
export const grants: Grants = {
  owner: [readAds, manageAds, spendAds, authorizeAds],
  admin: [readAds, manageAds, spendAds],
  editor: [readAds],
};
