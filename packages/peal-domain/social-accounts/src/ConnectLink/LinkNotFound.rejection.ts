import * as Domain from "@alchemy.run/domain";
import { ConnectLinkId } from "./ConnectLink.id.ts";

/** No connect link of the caller's workspace has this id. */
export class LinkNotFound extends Domain.Rejection(
  "LinkNotFound",
  { linkId: ConnectLinkId },
  { httpApiStatus: 404, description: "No connect link of the caller's workspace has this id." },
) {}
