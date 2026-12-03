import * as Domain from "@alchemy.run/domain";
import { EndpointId } from "./Endpoint.id.ts";
import { Listing } from "./Listing.ts";

/**
 * The workspace's roster now lists the endpoint as it stands: recorded
 * with every change of what it hears or of its status, so the next event
 * published in the workspace is filtered by it.
 */
export class EndpointListed extends Domain.Event("EndpointListed", {
  endpointId: EndpointId,
  listing: Listing,
}) {}
