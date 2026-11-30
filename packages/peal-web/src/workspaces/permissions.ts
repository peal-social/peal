import { grants as accessGrants } from "peal-domain-access/Grants";
import { grants as billingGrants } from "peal-domain-billing/Grants";
import { grants as mediaGrants } from "peal-domain-media/Grants";
import { grants as publishingGrants } from "peal-domain-publishing/Grants";
import { joinGrants } from "peal-domain-shared/Grants";
import type { Role } from "peal-domain-shared/Role";
import { grants as socialAccountsGrants } from "peal-domain-social-accounts/Grants";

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
  publishingGrants
);

/** The permissions a role holds, across the models the app reads. */
export const permissionsOf = (role: Role): readonly string[] => roleTable[role];
