import * as Context from "effect/Context";
import { UNNAMED_WORKSPACE } from "./UnnamedWorkspace.ts";

/**
 * What people call the account an alert is about, and its workspace. The domain sends these alerts,
 * so the mail can't ask it back: `PealRuntime` looks the names up and hands them over here.
 */
export const AlertedAccount = Context.Reference<{
  readonly handle: string;
  readonly workspaceName: string;
}>("Peal/AlertedAccount", {
  // Reads as "Reconnect your account on X".
  defaultValue: () => ({ handle: "your account", workspaceName: UNNAMED_WORKSPACE }),
});
