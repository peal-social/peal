import * as Domain from "@alchemy.run/domain";
import { PinAction } from "../Platform.ts";

/** Another pin or unpin request is already on its way to the platform for this comment. */
export class PinPending extends Domain.Rejection(
  "PinPending",
  { action: PinAction },
  {
    httpApiStatus: 409,
    description: "Another pin or unpin action on this comment is already in progress.",
  },
) {}
