import { grants as accessGrants, personOnly as accessPersonOnly } from "peal-domain-access/Grants";
import { grants as adsGrants, personOnly as adsPersonOnly } from "peal-domain-ads/Permissions";
import { grants as agentGrants } from "peal-domain-agent/Grants";
import { grants as analyticsGrants } from "peal-domain-analytics/Permissions";
import { grants as assistantGrants } from "peal-domain-assistant/Grants";
import { grants as billingGrants } from "peal-domain-billing/Grants";
import { grants as blogsGrants } from "peal-domain-blogs/Grants";
import { grants as inboxGrants } from "peal-domain-inbox/Grants";
import { grants as mediaGrants } from "peal-domain-media/Grants";
import { grants as publishingGrants } from "peal-domain-publishing/Grants";
import { type Grants, joinGrants } from "peal-domain-shared/Grants";
import { grants as socialAccountsGrants } from "peal-domain-social-accounts/Grants";
import { grants as webhooksGrants } from "peal-domain-webhooks/Grants";

/**
 * The permissions no hosted model grants yet, as the former server's roles
 * held them (`workspace/domain/roles.ts` on main), and those the first
 * ported models check without granting them: short links read `post:read`
 * and `organization:update`, the audit logs `audit-logs:read` (the former
 * `activity:read`, owners only). Each moves to the model that checks it,
 * as its own `grants`, when that model grants it. The notifications and
 * legal models grant nothing: a person's notices and their own
 * connections are theirs, whatever their role.
 */
const notYetPorted: Grants = {
  owner: [
    "audit-logs:read", "billing:read", "billing:manage", "invitation:create", "invitation:cancel", "media:read",
    "media:upload", "media:delete", "member:create", "organization:update", "organization:delete", "partner:read",
    "partner:manage", "post:read", "post:create", "post:update", "post:delete", "post:schedule", "post:approve",
    "post:publish",
  ],
  admin: [
    "billing:read", "billing:manage", "invitation:create", "invitation:cancel", "media:read", "media:upload",
    "media:delete", "member:create", "organization:update", "partner:read", "partner:manage", "post:read",
    "post:create", "post:update", "post:delete", "post:schedule", "post:approve", "post:publish",
  ],
  editor: [
    "media:read", "media:upload", "media:delete", "post:read", "post:create", "post:update", "post:delete",
    "post:schedule", "post:approve", "post:publish",
  ],
  contributor: ["media:read", "media:upload", "post:read", "post:create", "post:update"],
  viewer: ["media:read", "post:read"],
};

/**
 * Each role's permissions across every model: the table the session reads
 * on every request. A model's `grants` joins it here when it is hosted.
 */
export const roleTable = joinGrants(
  accessGrants,
  billingGrants,
  socialAccountsGrants,
  mediaGrants,
  publishingGrants,
  inboxGrants,
  analyticsGrants,
  adsGrants,
  blogsGrants,
  webhooksGrants,
  assistantGrants,
  agentGrants,
  notYetPorted,
);

/**
 * What only a person in their own session may use, across every model: the
 * session strips these from anyone else (a key, an application, staff acting
 * as someone).
 */
export const personOnlyPermissions: ReadonlySet<string> = new Set([...accessPersonOnly, ...adsPersonOnly]);

/**
 * What staff acting as someone never hold: the former server's 21
 * (`withheldWhileImpersonating`, `workspace/domain/membership.ts` on main),
 * with the inbox's and the webhooks' permissions under their new names, and
 * every permission only a person uses (`owner:manage` is new).
 */
export const withheldWhileImpersonating: ReadonlySet<string> = new Set([
  ...personOnlyPermissions,
  "ads:authorize", "ads:manage", "ads:spend", "apiKey:create", "apiKey:delete", "apiKey:read", "apiKey:update",
  "assistant:configure", "billing:manage", "social-accounts:connect", "inbox:read", "inbox:reply", "messages:read",
  "messages:send", "messages:manage", "organization:delete", "organization:secure", "partner:manage", "post:approve",
  "post:publish", "post:schedule", "webhooks:manage",
]);
