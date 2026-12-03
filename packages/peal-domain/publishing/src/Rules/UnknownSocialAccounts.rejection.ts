import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** The post names social accounts the workspace has not connected, or that take no posts. */
export class UnknownSocialAccounts extends Domain.Rejection(
  "UnknownSocialAccounts",
  { socialAccountIds: Schema.Array(SocialAccountId) },
  {
    httpApiStatus: 422,
    description:
      "The post names social accounts the workspace has not connected, or that take no posts.",
  },
) {}
