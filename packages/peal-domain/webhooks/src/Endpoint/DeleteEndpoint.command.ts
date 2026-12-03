import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "./Endpoint.id.ts";
import { EndpointNotFound } from "./EndpointNotFound.rejection.ts";

/** A member deleted the endpoint: nothing more is delivered to it, and its secrets are discarded. */
export class EndpointDeleted extends Domain.Event("EndpointDeleted", {
  workspaceId: WorkspaceId,
}) {}

/** The workspace's roster no longer lists the endpoint. */
export class EndpointUnlisted extends Domain.Event("EndpointUnlisted", {
  endpointId: EndpointId,
}) {}

/**
 * Delete an endpoint. A delivery on its way is dropped at its next attempt
 * without a request; its log stays until it expires. Needs
 * webhooks:manage. `Removal` decides it with the workspace's roster.
 */
export class DeleteEndpoint extends Domain.Command(
  "DeleteEndpoint",
  {
    middleware: [Session, Audited],
    input: { endpointId: EndpointId, workspaceId: WorkspaceId },
    events: [EndpointDeleted, EndpointUnlisted],
    rejects: [MissingPermission, EndpointNotFound],
  },
  {
    description:
      "Deletes an endpoint and its signing secrets. Its delivery log stays until it expires. Needs webhooks:manage.",
  },
) {}
