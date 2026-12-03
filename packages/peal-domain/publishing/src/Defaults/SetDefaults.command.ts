import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { TargetOptionsSchema } from "../Rules/TargetOptions.ts";
import { DefaultsNotFound } from "./DefaultsNotFound.rejection.ts";
import { DefaultsStanding } from "./DefaultsStanding.ts";

/** A member kept these options as what the workspace's new posts take on the social account, in place of any before. */
export class DefaultsSet extends Domain.Event("DefaultsSet", {
  workspaceId: WorkspaceId,
  options: TargetOptionsSchema,
}) {}

/**
 * Keep the options new posts take on one of the workspace's social accounts when
 * they ask for its defaults: its platform's own, unfinished as a draft's
 * may be, and naming no file of the library.
 */
export class SetDefaults extends Domain.Command(
  "SetDefaults",
  {
    middleware: [Session, Audited],
    input: {
      socialAccountId: SocialAccountId,
      workspaceId: WorkspaceId,
      options: TargetOptionsSchema,
    },
    events: [DefaultsSet],
    rejects: [MissingPermission, DefaultsNotFound, ContentRejected],
    reply: DefaultsStanding,
  },
  {
    description:
      "Keeps the options new posts take on a social account when they ask for its defaults, in place of any before. They may name no file of the library. Needs post:update.",
  },
) {}
