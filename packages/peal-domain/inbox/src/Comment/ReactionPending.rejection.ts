import * as Domain from "@alchemy.run/domain";
import { ReactionAction } from "../Platform.ts";

/** Another like/unlike action on this comment or post is already in flight. */
export class ReactionPending extends Domain.Rejection(
  "ReactionPending",
  { action: ReactionAction },
  {
    httpApiStatus: 409,
    description: "Another like or unlike action on this target is already in progress.",
  },
) {}
