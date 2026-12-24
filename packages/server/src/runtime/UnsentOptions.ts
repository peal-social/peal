import type { UnsentTargetOptions } from "@peal/shared/TargetOptions";
import { unsentTargetOptions } from "@peal/shared/TargetOptions";
import * as Context from "effect/Context";

/** The options this server refuses because no adapter sends them. Tests bring a list of their own. */
export const UnsentOptions = Context.Reference<UnsentTargetOptions>("Peal/UnsentOptions", {
  defaultValue: () => unsentTargetOptions,
});
