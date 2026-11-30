import { grants as accessGrants, personOnly as accessPersonOnly } from "peal-domain-access/Grants";
import { grants as accountsGrants } from "peal-domain-accounts/Grants";
import { grants as billingGrants } from "peal-domain-billing/Grants";
import { grants as mediaGrants } from "peal-domain-media/Grants";
import { grants as publishingGrants } from "peal-domain-publishing/Grants";
import { type Grants, joinGrants } from "peal-domain-shared/Grants";

/**
 * The permissions of the contexts not yet ported, as the former server's
 * roles held them (`workspace/domain/roles.ts` on main), and those the two
 * ported models check without granting them yet: short links read
 * `post:read`, `analytics:read` and `organization:update`, the audit logs
 * `audit-logs:read` (the former `activity:read`, owners only). Each moves to
 * the model that checks it, as its own `grants`, when that model is ported.
 */
const notYetPorted: Grants = {
  owner: [
    "ads:read", "ads:manage", "ads:spend", "ads:authorize", "analytics:read", "assistant:use", "assistant:configure",
    "audit-logs:read", "billing:read", "billing:manage", "channel:read", "channel:connect", "channel:disconnect",
    "engagement:read", "engagement:reply", "engagement:message", "engagement:readMessages", "invitation:create",
    "invitation:cancel", "media:read", "media:upload", "media:delete", "member:create", "organization:update",
    "organization:delete", "partner:read", "partner:manage", "post:read", "post:create", "post:update", "post:delete",
    "post:schedule", "post:approve", "post:publish", "webhook:read", "webhook:manage",
  ],
  admin: [
    "ads:read", "ads:manage", "ads:spend", "analytics:read", "assistant:use", "assistant:configure", "billing:read",
    "billing:manage", "channel:read", "channel:connect", "channel:disconnect", "engagement:read", "engagement:reply",
    "engagement:message", "engagement:readMessages", "invitation:create", "invitation:cancel", "media:read",
    "media:upload", "media:delete", "member:create", "organization:update", "partner:read", "partner:manage",
    "post:read", "post:create", "post:update", "post:delete", "post:schedule", "post:approve", "post:publish",
    "webhook:read", "webhook:manage",
  ],
  editor: [
    "ads:read", "analytics:read", "assistant:use", "channel:read", "engagement:read", "engagement:reply",
    "engagement:message", "engagement:readMessages", "media:read", "media:upload", "media:delete", "post:read",
    "post:create", "post:update", "post:delete", "post:schedule", "post:approve", "post:publish",
  ],
  contributor: [
    "analytics:read", "assistant:use", "channel:read", "engagement:read", "media:read", "media:upload", "post:read",
    "post:create", "post:update",
  ],
  viewer: ["analytics:read", "channel:read", "engagement:read", "media:read", "post:read"],
};

/**
 * Each role's permissions across every model: the table the session reads
 * on every request. A model's `grants` joins it here when it is ported.
 */
export const roleTable = joinGrants(accessGrants, billingGrants, accountsGrants, mediaGrants, publishingGrants, notYetPorted);

/**
 * What only a person in their own session may use, across every model: the
 * session strips these from anyone else (a key, an application, staff acting
 * as someone). `ads:authorize` is the former server's, until ads are ported.
 */
export const personOnlyPermissions: ReadonlySet<string> = new Set([...accessPersonOnly, "ads:authorize"]);

/**
 * What staff acting as someone never hold: the former server's 21
 * (`withheldWhileImpersonating`, `workspace/domain/membership.ts` on main),
 * and every permission only a person uses (`owner:manage` is new).
 */
export const withheldWhileImpersonating: ReadonlySet<string> = new Set([
  ...personOnlyPermissions,
  "ads:authorize", "ads:manage", "ads:spend", "apiKey:create", "apiKey:delete", "apiKey:read", "apiKey:update",
  "assistant:configure", "billing:manage", "channel:connect", "accounts:connect", "engagement:message", "engagement:read",
  "engagement:readMessages", "engagement:reply", "organization:delete", "organization:secure", "partner:manage",
  "post:approve", "post:publish", "post:schedule", "webhook:manage",
]);
