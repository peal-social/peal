import * as Schema from "effect/Schema";

/**
 * What a partner key may do with the workspaces its partner owns: list and
 * read them, create and change them, and offboard them with everything
 * they hold.
 */
export const PartnerScope = Schema.Literals([
  "workspaces:read",
  "workspaces:write",
  "workspaces:delete",
]);
export type PartnerScope = typeof PartnerScope.Type;

/**
 * The permissions a partner key may be given in the workspaces its
 * partner owns, by the names each model checks: posting and what it needs,
 * reading what is said under those posts and answering it (a customer's
 * workspace has no member to do it), the assistant and its own provider,
 * the files, the figures and the webhooks. Never members, invitations,
 * keys, the workspace itself, billing changes or anything of ads (a boost
 * spends the customer's money on an owner's decision in person).
 */
export const partnerKeyPermissions: ReadonlyArray<string> = [
  "audit-logs:read",
  "analytics:read",
  "assistant:use",
  "assistant:configure",
  "billing:read",
  "social-accounts:read",
  "social-accounts:connect",
  "inbox:read",
  "inbox:reply",
  "media:read",
  "media:upload",
  "media:delete",
  "post:read",
  "post:create",
  "post:update",
  "post:delete",
  "post:schedule",
  "post:approve",
  "post:publish",
  "webhooks:read",
  "webhooks:manage",
];

/** What a partner key's secret starts with, so it is recognised in a file or a log, and never taken for an API key. */
export const partnerKeyPrefix = "peal_partner_";

/** How many of a partner key's first characters are kept in clear: the prefix and four more. */
export const partnerStartLength = partnerKeyPrefix.length + 4;
