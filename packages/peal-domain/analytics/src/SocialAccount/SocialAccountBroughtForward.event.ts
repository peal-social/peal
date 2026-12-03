import * as Domain from "@alchemy.run/domain";
import { SocialAccountState } from "./SocialAccountState.ts";

/** Everything a social account was, in one event: what stands in for its history once it compacts (`Condense`). */
export class SocialAccountBroughtForward extends Domain.Event("SocialAccountBroughtForward", {
  state: SocialAccountState,
}) {}
