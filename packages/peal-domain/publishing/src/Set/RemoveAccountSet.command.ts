import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { NameKey } from "../Saved/Name.id.ts";
import { AccountSetId } from "./AccountSet.id.ts";
import { AccountSetNotFound } from "./AccountSetNotFound.rejection.ts";

/** A member removed an account set. `AccountSetTidying` lets its name go and stops counting it. */
export class AccountSetRemoved extends Domain.Event("AccountSetRemoved", { freedName: NameKey }) {}

/** Remove an account set. Posts started from it keep what they took. */
export class RemoveAccountSet extends Domain.Command(
  "RemoveAccountSet",
  {
    middleware: [Session, Audited],
    input: { setId: AccountSetId },
    events: [AccountSetRemoved],
    rejects: [MissingPermission, AccountSetNotFound],
  },
  { description: "Removes an account set. Posts started from it keep what they took. Needs post:update." },
) {}
