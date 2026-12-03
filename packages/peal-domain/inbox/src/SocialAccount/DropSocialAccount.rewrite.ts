import * as Domain from "@alchemy.run/domain";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

/** Removes what the inbox kept of a social account of an erased workspace. */
export class DropSocialAccount extends Domain.Rewrite(
  "DropSocialAccount",
  { of: SocialAccount, delete: true },
  {
    description:
      "Removes what the inbox kept of a social account: its threads' ids, its automations' ids and its day's count.",
  },
) {}
