import * as Domain from "@alchemy.run/domain";
import { EndpointId } from "./Endpoint.id.ts";

/** The endpoint is disabled: nothing is sent to it by hand until a member enables it. */
export class EndpointNotEnabled extends Domain.Rejection(
  "EndpointNotEnabled",
  { endpointId: EndpointId },
  { httpApiStatus: 409, description: "The endpoint is disabled. Enable it first." },
) {}
