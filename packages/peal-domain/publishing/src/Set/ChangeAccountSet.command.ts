import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { NameKey } from "../Saved/Name.id.ts";
import { AccountSetId } from "./AccountSet.id.ts";
import { AccountSetNotFound } from "./AccountSetNotFound.rejection.ts";
import { OptionsWithoutAccount, SetDetails } from "./CreateAccountSet.command.ts";

/**
 * A member changed an account set; posts started from it keep what they
 * took. `freedName` is the name it had, when it has another now.
 */
export class AccountSetChanged extends Domain.Event("AccountSetChanged", {
  ...SetDetails,
  freedName: Schema.NullOr(NameKey),
}) {}

/** Replace an account set's name, accounts and options. */
export class ChangeAccountSet extends Domain.Command(
  "ChangeAccountSet",
  {
    middleware: [Session, Audited],
    input: { setId: AccountSetId, workspaceId: WorkspaceId, ...SetDetails },
    events: [AccountSetChanged, NameTaken],
    rejects: [MissingPermission, AccountSetNotFound, NameInUse, OptionsWithoutAccount, ContentRejected],
    reply: { name: Schema.String },
  },
  {
    description:
      "Replaces an account set's name, accounts and options. Posts started from it keep what they took. Needs post:update.",
  },
) {}
