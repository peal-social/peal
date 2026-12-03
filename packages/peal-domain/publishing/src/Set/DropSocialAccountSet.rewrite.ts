import * as Domain from "@alchemy.run/domain";
import { SocialAccountSet } from "./SocialAccountSet.aggregate.ts";

/** Removes a deleted workspace's social account set: every event, with its name and options. */
export class DropSocialAccountSet extends Domain.Rewrite("DropSocialAccountSet", {
  of: SocialAccountSet,
  delete: true,
}) {}
