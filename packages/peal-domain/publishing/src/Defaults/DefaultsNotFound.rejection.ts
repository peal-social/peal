import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** The social account has no default options in the caller's workspace, or another workspace keeps them. */
export class DefaultsNotFound extends Domain.Rejection(
  "DefaultsNotFound",
  { socialAccountId: SocialAccountId },
  {
    httpApiStatus: 404,
    description: "The social account has no default options in the caller's workspace.",
  },
) {}
