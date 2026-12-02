import {
  grants as accessGrants,
  personOnly as accessPersonOnly,
} from "peal-domain-access/Grants";
import {
  grants as adsGrants,
  personOnly as adsPersonOnly,
} from "peal-domain-ads/Permissions";
import { grants as agentGrants } from "peal-domain-agent/Grants";
import { grants as analyticsGrants } from "peal-domain-analytics/Permissions";
import { grants as assistantGrants } from "peal-domain-assistant/Grants";
import { grants as auditLogsGrants } from "peal-domain-audit-logs/Grants";
import { grants as billingGrants } from "peal-domain-billing/Grants";
import { grants as blogsGrants } from "peal-domain-blogs/Grants";
import { grants as inboxGrants } from "peal-domain-inbox/Grants";
import { grants as mediaGrants } from "peal-domain-media/Grants";
import { grants as publishingGrants } from "peal-domain-publishing/Grants";
import { joinGrants } from "peal-domain-shared/Grants";
import { withheldWhileActingAs } from "peal-domain-shared/Impersonation";
import type { Role } from "peal-domain-shared/Role";
import { grants as socialAccountsGrants } from "peal-domain-social-accounts/Grants";
import { grants as webhooksGrants } from "peal-domain-webhooks/Grants";

// What a member may do, as the screens read it to offer only what the
// models would accept: each model's own `grants`, joined as the server's
// session joins them. The server decides every call again; a permission a
// model checks without granting it yet (the short links') is not here, so
// their pages show the model's refusal instead.

const roleTable = joinGrants(
  accessGrants,
  billingGrants,
  socialAccountsGrants,
  mediaGrants,
  publishingGrants,
  blogsGrants,
  webhooksGrants,
  inboxGrants,
  assistantGrants,
  agentGrants,
  analyticsGrants,
  adsGrants,
  auditLogsGrants
);

/** The permissions a role holds, across the models the app reads. */
export const permissionsOf = (role: Role): readonly string[] => roleTable[role];

/** What only a person in their own session uses: never a key's, an application's or staff's. */
const personOnly: ReadonlySet<string> = new Set([
  ...accessPersonOnly,
  ...adsPersonOnly,
]);

/** What staff acting as someone never hold, as the server's session strips it. */
const withheld: ReadonlySet<string> = new Set([
  ...personOnly,
  ...withheldWhileActingAs,
]);

/**
 * Of a member's permissions, those a key they make may hold: the server
 * refuses a key the others, or strips them from it at every request.
 */
export const grantableToKeys = (
  permissions: readonly string[]
): readonly string[] =>
  permissions.filter((permission) => !personOnly.has(permission));

/**
 * The permissions a role holds for whoever opens the page: all of them in
 * the person's own session; while staff act as them, none the server
 * withholds then (the inbox, messages, keys, publishing…), so no screen
 * offers what the server would refuse.
 */
export const permissionsFor = (
  role: Role,
  impersonated: boolean
): readonly string[] =>
  impersonated
    ? permissionsOf(role).filter((permission) => !withheld.has(permission))
    : permissionsOf(role);
