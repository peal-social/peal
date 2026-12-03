import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import { localState } from "alchemy/State";
import * as Effect from "effect/Effect";
import { cliImage } from "./src/CliImage.ts";
import { readCliImageSettings } from "./src/Settings.ts";

/**
 * The CLI image stack: `ghcr.io/peal-social/peal-cli` for one release of the
 * command line, deployed by the release workflow's `cli-image` job with its
 * own token (../AGENTS.md). Its state is the run's own, on the runner: each
 * release is one deploy, and nothing is ever destroyed (an image's tags
 * stay in the registry).
 */
export default Alchemy.Stack(
  "CliImage",
  {
    providers: Docker.providers(),
    state: localState(),
    secrets: [Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const settings = yield* readCliImageSettings;
    // A release file that is not the release's, or one missing, stops the
    // deploy before anything is built.
    return yield* cliImage(settings).pipe(Effect.orDie);
  }),
);
