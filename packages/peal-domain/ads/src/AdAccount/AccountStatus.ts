import * as Schema from "effect/Schema";

/**
 * Whether the network lets the account run ads, as the network says: only
 * an `active` account takes a boost. The old server's names, kept.
 */
export const AccountStatus = Schema.Literals([
  "active",
  "inGracePeriod",
  "unsettled",
  "pendingReview",
  "disabled",
  "closed",
  "unknown",
]);
export type AccountStatus = typeof AccountStatus.Type;
