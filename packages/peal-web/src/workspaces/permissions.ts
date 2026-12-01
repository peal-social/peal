import { grants as accessGrants } from "peal-domain-access/Grants";
import { grants as adsGrants } from "peal-domain-ads/Permissions";
import { grants as agentGrants } from "peal-domain-agent/Grants";
import { grants as analyticsGrants } from "peal-domain-analytics/Permissions";
import { grants as assistantGrants } from "peal-domain-assistant/Grants";
import { grants as billingGrants } from "peal-domain-billing/Grants";
import { grants as blogsGrants } from "peal-domain-blogs/Grants";
import { grants as inboxGrants } from "peal-domain-inbox/Grants";
import { grants as mediaGrants } from "peal-domain-media/Grants";
import { grants as publishingGrants } from "peal-domain-publishing/Grants";
import { joinGrants } from "peal-domain-shared/Grants";
import type { Role } from "peal-domain-shared/Role";
import { grants as socialAccountsGrants } from "peal-domain-social-accounts/Grants";
import { grants as webhooksGrants } from "peal-domain-webhooks/Grants";

// What a member may do, as the screens read it to offer only what the
// models would accept: each model's own `grants`, joined as the server's
// session joins them. The server decides every call again; a permission a
// model checks without granting it yet (the short links' and the audit
// logs') is not here, so their pages show the model's refusal instead.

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
  adsGrants
);

/** The permissions a role holds, across the models the app reads. */
export const permissionsOf = (role: Role): readonly string[] => roleTable[role];
