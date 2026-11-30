import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DefaultsNotFound } from "./DefaultsNotFound.rejection.ts";
import { DefaultsStanding } from "./DefaultsStanding.ts";

/** A member left the account without default options. */
export class DefaultsCleared extends Domain.Event("DefaultsCleared", {}) {}

/** Leave one of the workspace's accounts without default options. */
export class ClearDefaults extends Domain.Command(
  "ClearDefaults",
  {
    middleware: [Session, Audited],
    input: { accountId: ChannelId, workspaceId: WorkspaceId },
    events: [DefaultsCleared],
    rejects: [MissingPermission, DefaultsNotFound],
    reply: DefaultsStanding,
  },
  { description: "Leaves an account without default options. Needs post:update." },
) {}
