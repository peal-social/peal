import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";

/** The account still owns workspaces: offboard them first. */
export class PartnerOwnsWorkspaces extends Domain.Rejection(
  "PartnerOwnsWorkspaces",
  { workspaces: Schema.Int },
  {
    httpApiStatus: 409,
    description: "The partner account still owns workspaces: offboard each one before closing it.",
  },
) {}

/** The partner account is closed: its keys stop working. */
export class PartnerClosed extends Domain.Event("PartnerClosed", {
  previousConnectOrigin: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
}) {}

/**
 * Close the workspace's partner account, once it owns no workspace. Its
 * keys stop working from the next request. Needs partner:manage.
 */
export class ClosePartner extends Domain.Command(
  "ClosePartner",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId },
    events: [PartnerClosed],
    rejects: [MissingPermission, PartnerNotFound, PartnerOwnsWorkspaces],
  },
  {
    description:
      "Closes the workspace's partner account once it owns no workspace; its keys stop working. Needs partner:manage.",
  },
) {}
