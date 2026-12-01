import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PartnerName } from "./Details.ts";
import { Partnering } from "./Partnering.middleware.ts";

/** This server does not let a workspace's people open a partner account: its staff do. */
export class PartnerAccountsClosed extends Domain.Rejection(
  "PartnerAccountsClosed",
  {},
  {
    httpApiStatus: 403,
    description: "This server's staff open partner accounts: ask the operator.",
  },
) {}

/** The workspace has a partner account open already. */
export class AlreadyPartner extends Domain.Rejection(
  "AlreadyPartner",
  {},
  { httpApiStatus: 409, description: "The workspace has a partner account open already." },
) {}

/**
 * The workspace became a partner's home: its owners and admins run the
 * account from it. `generation` counts the times it was opened, so a key
 * made before a closing never works again. `by` says whether a member or
 * the server's staff opened it.
 */
export class PartnerOpened extends Domain.Event("PartnerOpened", {
  name: PartnerName,
  generation: Schema.Int,
  by: Schema.Literals(["member", "staff"]),
}) {}

/**
 * Open a partner account in the workspace, under a name its customers
 * read. Needs partner:manage, and a server that lets its people open one
 * (`PEAL_PARTNER_SELF_SERVICE`); otherwise its staff do (`GrantPartner`).
 */
export class OpenPartner extends Domain.Command(
  "OpenPartner",
  {
    middleware: [Session, Audited, Partnering],
    input: { workspaceId: WorkspaceId, name: PartnerName },
    events: [PartnerOpened],
    rejects: [MissingPermission, PartnerAccountsClosed, AlreadyPartner],
  },
  {
    description:
      "Opens a partner account in the workspace, under the name its customers read, so a product can make a workspace for each of its customers with a partner key. Needs partner:manage, which owners and admins hold, on a server that lets its people open one; otherwise its staff do.",
  },
) {}
