import * as Domain from "@alchemy.run/domain";
import { FollowUpId } from "./FollowUp.id.ts";

/** No follow-up of the caller's workspace has this id: none was armed on that target and kind. */
export class FollowUpNotFound extends Domain.Rejection(
  "FollowUpNotFound",
  { followUpId: FollowUpId },
  { httpApiStatus: 404, description: "No follow-up of the caller's workspace has this id." },
) {}
