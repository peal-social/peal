import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { NameKey } from "../Saved/Name.id.ts";
import { OptionsWithoutSocialAccount, SetDetails } from "./CreateSocialAccountSet.command.ts";
import { SocialAccountSetId } from "./SocialAccountSet.id.ts";
import { SocialAccountSetNotFound } from "./SocialAccountSetNotFound.rejection.ts";

/**
 * A member changed a social account set; posts started from it keep what they
 * took. `freedName` is the name it had, when it has another now.
 */
export class SocialAccountSetChanged extends Domain.Event("SocialAccountSetChanged", {
  ...SetDetails,
  freedName: Schema.NullOr(NameKey),
}) {}

/** Replace a social account set's name, social accounts and options. */
export class ChangeSocialAccountSet extends Domain.Command(
  "ChangeSocialAccountSet",
  {
    middleware: [Session, Audited],
    input: { setId: SocialAccountSetId, workspaceId: WorkspaceId, ...SetDetails },
    events: [SocialAccountSetChanged, NameTaken],
    rejects: [
      MissingPermission,
      SocialAccountSetNotFound,
      NameInUse,
      OptionsWithoutSocialAccount,
      ContentRejected,
    ],
    reply: { name: Schema.String },
  },
  {
    description:
      "Replaces a social account set's name, social accounts and options. Posts started from it keep what they took. Needs post:update.",
  },
) {}
