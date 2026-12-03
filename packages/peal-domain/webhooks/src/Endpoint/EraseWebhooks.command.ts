import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "./Endpoint.id.ts";

/**
 * The workspace is being erased: its roster lists no endpoint from now on,
 * so nothing more is published there, and the `Erase` saga removes the
 * endpoints it had (`endpointIds`), their secrets, their deliveries and
 * the events those carried.
 */
export class WebhooksErased extends Domain.Event("WebhooksErased", {
  endpointIds: Schema.Array(EndpointId),
}) {}

/**
 * Erase everything the workspace has of webhooks. Sent by the workspace's
 * erasure, through the internal Api, with a command id derived from it;
 * never refused, and a workspace already erased records it again with no
 * endpoint.
 */
export class EraseWebhooks extends Domain.Command(
  "EraseWebhooks",
  { input: { workspaceId: WorkspaceId }, events: [WebhooksErased] },
  {
    description:
      "Removes a workspace's endpoints, their secrets, their deliveries and their events.",
  },
) {}
