import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { NameKey } from "../Saved/Name.id.ts";
import { SocialAccountSetId } from "./SocialAccountSet.id.ts";
import { SocialAccountSetNotFound } from "./SocialAccountSetNotFound.rejection.ts";

/** A member removed a social account set. `SocialAccountSetTidying` lets its name go and stops counting it. */
export class SocialAccountSetRemoved extends Domain.Event("SocialAccountSetRemoved", {
  freedName: NameKey,
}) {}

/** Remove a social account set. Posts started from it keep what they took. */
export class RemoveSocialAccountSet extends Domain.Command(
  "RemoveSocialAccountSet",
  {
    middleware: [Session, Audited],
    input: { setId: SocialAccountSetId },
    events: [SocialAccountSetRemoved],
    rejects: [MissingPermission, SocialAccountSetNotFound],
  },
  {
    description:
      "Removes a social account set. Posts started from it keep what they took. Needs post:update.",
  },
) {}
