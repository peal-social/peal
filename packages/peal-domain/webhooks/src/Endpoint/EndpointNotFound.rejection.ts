import * as Domain from "@alchemy.run/domain";
import { EndpointId } from "./Endpoint.id.ts";

/** No endpoint of the caller's workspace has this id. */
export class EndpointNotFound extends Domain.Rejection(
  "EndpointNotFound",
  { endpointId: EndpointId },
  { httpApiStatus: 404, description: "No endpoint of this workspace has this id." },
) {}
