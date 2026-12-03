import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/**
 * No account is connected under this id for the caller: none was, it was
 * disconnected, it belongs to another workspace, or its connection is not
 * finished yet. Every case reads the same, so a caller learns nothing of
 * other workspaces' accounts.
 */
export class AccountNotFound extends Domain.Rejection(
  "AccountNotFound",
  { accountId: SocialAccountId },
  {
    httpApiStatus: 404,
    description: "No account is connected under this id in the caller's workspace.",
  },
) {}
