import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";

/** A member took the link back: it connects nothing more. */
export class LinkRevoked extends Domain.Event("LinkRevoked", { workspaceId: WorkspaceId }) {}

/** Take a connect link back before it is used. One already over stays as it is. */
export class RevokeLink extends Domain.Command(
  "RevokeLink",
  {
    middleware: [Session, Audited],
    input: { linkId: ConnectLinkId },
    events: [LinkRevoked],
    rejects: [MissingPermission, LinkNotFound],
  },
  {
    description:
      "Takes a connect link back, so its address connects nothing more. One used up, run out or taken back already records nothing. Needs social-accounts:connect.",
  },
) {}
