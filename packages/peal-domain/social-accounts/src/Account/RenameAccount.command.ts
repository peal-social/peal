import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { Label } from "./Profile.ts";

/** The workspace gave the account a name of its own, or took it back (null). */
export class AccountRenamed extends Domain.Event("AccountRenamed", {
  label: Schema.NullOr(Label),
}) {}

/** Give an account the name the workspace calls it by, or take it back. */
export class RenameAccount extends Domain.Command(
  "RenameAccount",
  {
    middleware: [Session, Audited],
    input: { accountId: SocialAccountId, label: Schema.NullOr(Label) },
    events: [AccountRenamed],
    rejects: [MissingPermission, AccountNotFound],
    reply: { label: Schema.NullOr(Label) },
  },
  {
    description:
      "Gives an account the name the workspace calls it by, shown beside the platform's handle and never sent anywhere, or takes it back with null. Needs social-accounts:connect.",
  },
) {}
