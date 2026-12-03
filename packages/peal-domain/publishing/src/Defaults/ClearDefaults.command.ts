import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DefaultsNotFound } from "./DefaultsNotFound.rejection.ts";
import { DefaultsStanding } from "./DefaultsStanding.ts";

/** A member left the social account without default options. */
export class DefaultsCleared extends Domain.Event("DefaultsCleared", {}) {}

/** Leave one of the workspace's social accounts without default options. */
export class ClearDefaults extends Domain.Command(
  "ClearDefaults",
  {
    middleware: [Session, Audited],
    input: { socialAccountId: SocialAccountId, workspaceId: WorkspaceId },
    events: [DefaultsCleared],
    rejects: [MissingPermission, DefaultsNotFound],
    reply: DefaultsStanding,
  },
  { description: "Leaves a social account without default options. Needs post:update." },
) {}
