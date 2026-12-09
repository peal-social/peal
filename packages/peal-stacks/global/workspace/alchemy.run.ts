import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as GoogleWorkspace from "peal-stacks-providers/GoogleWorkspace/Providers";
import { PlainSettings, ProtonPassSecrets } from "./src/Secrets.ts";
import { readWorkspaceSecrets, workspaceSettings } from "./src/Settings.ts";
import { WorkspaceStack, workspaceStage } from "./src/Stack.ts";
import { workspace } from "./src/Workspace.ts";

/**
 * The Workspace stack, one stage (`peal`): Peal's Google Workspace user
 * aliases, auto-forwarding to the owner's centralized mailbox, and Gmail
 * labels/filters. State lives in Cloudflare's encrypted store beside the
 * other stacks.
 */
export default WorkspaceStack.make(
  {
    providers: GoogleWorkspace.providers(),
    state: Cloudflare.state(),
    secrets: [
      PlainSettings,
      Alchemy.Secrets.DotEnv(),
      ProtonPassSecrets,
      Alchemy.Secrets.ProcessEnv(),
    ],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (stage !== workspaceStage) {
      return yield* Effect.die(
        new Error(
          `The Workspace stack has one stage, "${workspaceStage}", not "${stage}": pass --stage ${workspaceStage}.`,
        ),
      );
    }
    const secrets = yield* readWorkspaceSecrets;
    return yield* workspace(workspaceSettings, secrets);
  }),
);
