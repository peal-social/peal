import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import { organisation } from "./src/Organisation.ts";
import { gitHubSettings } from "./src/Settings.ts";
import { GitHubStack, gitHubStage } from "./src/Stack.ts";

/**
 * The GitHub stack, one stage (`peal`): what Peal's GitHub organisation
 * holds besides the main repository's own code. GitHub is reached with the
 * deploying operator's `gh auth token`, passed in `GITHUB_TOKEN` and never
 * stored (../AGENTS.md); the state is in Cloudflare's encrypted store, beside
 * the other stacks'.
 */
export default GitHubStack.make(
  {
    providers: GitHub.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (stage !== gitHubStage) {
      return yield* Effect.die(
        new Error(
          `The GitHub stack has one stage, "${gitHubStage}", not "${stage}": pass --stage ${gitHubStage}.`,
        ),
      );
    }
    return yield* organisation(gitHubSettings);
  }),
);
