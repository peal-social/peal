import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** No social account of the caller's workspace has this id, or it left. */
export class SocialAccountNotFound extends Domain.Rejection(
  "SocialAccountNotFound",
  { socialAccountId: SocialAccountId },
  { httpApiStatus: 404, description: "No social account of this workspace has this id." },
) {}
