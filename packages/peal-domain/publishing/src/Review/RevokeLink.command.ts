import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { LinkId } from "./Link.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";

/** A member ended a link before its time. */
export class LinkRevoked extends Domain.Event("LinkRevoked", {}) {}

/** End a link now. Revoking one already ended changes nothing. */
export class RevokeLink extends Domain.Command(
  "RevokeLink",
  {
    middleware: [Session, Audited],
    input: { linkId: LinkId },
    events: [LinkRevoked],
    rejects: [MissingPermission, LinkNotFound],
  },
  { description: "Ends a link now: whoever holds it can no longer open it. Needs post:approve." },
) {}
