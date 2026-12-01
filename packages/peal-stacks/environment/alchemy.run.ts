import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Account } from "peal-stacks-account/Stack";

import { environment } from "./src/Environment.ts";
import {
  environmentSettings,
  environmentStages,
  isEnvironmentStage,
} from "./src/Settings.ts";
import { sshConnector } from "./src/SshConnector.ts";
import { Environment } from "./src/Stack.ts";

/**
 * The Environment stack: one stage per environment, `sandbox` and
 * `production`, which differ by their settings alone (src/Settings.ts). It
 * reads the Account stack's `peal` stage, deployed first. Any other stage
 * is refused, so a deploy without `--stage` makes nothing. Where the
 * environment has SSH's own tunnel, it also runs that tunnel's connector
 * on the server's engine, over SSH (src/SshConnector.ts).
 */
export default Environment.make(
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Docker.providers()),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.DotEnv(), Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (!isEnvironmentStage(stage)) {
      return yield* Effect.die(
        new Error(
          `The Environment stack has the stages ${environmentStages.join(" and ")}, not "${stage}": pass --stage.`
        )
      );
    }
    const account = yield* Account.stage.peal;
    const settings = environmentSettings[stage];
    const outputs = yield* environment(settings, account);
    if (settings.sshTunnel !== "none") {
      yield* sshConnector(settings, outputs.sshTunnelToken);
    }
    return outputs;
  })
);
