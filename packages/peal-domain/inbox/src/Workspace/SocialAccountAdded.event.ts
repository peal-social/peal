import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** A workspace's social account has its first thread followed: erasing the workspace reaches it. */
export class SocialAccountAdded extends Domain.Event("SocialAccountAdded", {
  socialAccountId: SocialAccountId,
}) {}
