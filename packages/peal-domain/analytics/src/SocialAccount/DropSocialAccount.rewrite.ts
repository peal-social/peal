import * as Domain from "@alchemy.run/domain";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

/** Removes a social account Peal no longer keeps: forgotten, handed over, or of an erased workspace. */
export class DropSocialAccount extends Domain.Rewrite(
  "DropSocialAccount",
  { of: SocialAccount, delete: true },
  { description: "Removes a tracked social account and everything built from it." },
) {}
