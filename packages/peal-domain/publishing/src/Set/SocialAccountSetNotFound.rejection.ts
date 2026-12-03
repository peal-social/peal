import * as Domain from "@alchemy.run/domain";
import { SocialAccountSetId } from "./SocialAccountSet.id.ts";

/** No social account set of the caller's workspace has this id: never saved, removed, or another workspace's. */
export class SocialAccountSetNotFound extends Domain.Rejection(
  "SocialAccountSetNotFound",
  { setId: SocialAccountSetId },
  {
    httpApiStatus: 404,
    description: "No social account set of the caller's workspace has this id.",
  },
) {}
