import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PartnerName } from "./Details.ts";
import { AlreadyPartner, PartnerOpened } from "./OpenPartner.command.ts";

/**
 * Open a partner account for a workspace that asked the operator, as the
 * server's staff, whatever the server lets its people do.
 */
export class GrantPartner extends Domain.Command(
  "GrantPartner",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, name: PartnerName },
    events: [PartnerOpened],
    rejects: [StaffOnly, AlreadyPartner],
  },
  {
    description:
      "Opens a partner account for the workspace, under the name its customers read, as the server's staff. Staff only.",
  },
) {}
