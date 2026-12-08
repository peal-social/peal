import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { Environment } from "peal-stacks-environment/Stack";
import { Servers } from "peal-stacks-servers/Stack";
import { dockerHostOf } from "./src/DockerHost.ts";
import { providers } from "./src/Providers.ts";
import { ProtonPassSecrets } from "./src/Secrets.ts";
import { uptimeSettings } from "./src/Settings.ts";
import { Uptime, uptimeStage } from "./src/Stack.ts";
import { uptime } from "./src/Uptime.ts";

/**
 * The Uptime stack: Gatus, the public status page and Caddy, on the
 * sandbox's server (the Servers stack's `sandbox` stage), watching
 * production and the sandbox from outside. One stage, `peal`; its state is
 * in Cloudflare's encrypted store. It reads the sandbox's uptime service
 * token from the Environment stack, and its alerting credentials from
 * Proton Pass at deploy (`src/Secrets.ts`, AGENTS.md).
 */
export default Uptime.make(
  {
    providers: providers(),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.DotEnv(), ProtonPassSecrets, Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (stage !== uptimeStage) {
      return yield* Effect.die(
        new Error(`The Uptime stack has one stage, ${uptimeStage}, not "${stage}": pass --stage.`),
      );
    }
    const server = yield* Servers.stage.sandbox;
    const sandbox = yield* Environment.stage.sandbox;
    // Where the Servers stack says SSH reaches the server: the sandbox's own
    // tunnel behind Access. PEAL_UPTIME_DOCKER_HOST still wins over it.
    const configured = yield* Config.option(Config.String("PEAL_UPTIME_DOCKER_HOST"));
    const host = server.sshTarget.pipe(Output.map((target) => dockerHostOf(configured, target)));
    const token = sandbox.uptimeAccessToken;
    return yield* uptime(uptimeSettings, {
      host,
      accessTokens: {
        sandbox: {
          clientId: token.pipe(
            Output.mapEffect((value) =>
              value === undefined
                ? Effect.die(new Error("The sandbox has no uptime token."))
                : Effect.succeed(value.clientId),
            ),
          ),
          clientSecret: token.pipe(
            Output.mapEffect((value) =>
              value?.clientSecret === undefined
                ? Effect.die(
                    new Error(
                      "The sandbox's uptime token has no secret in the Environment stack's state: rotate it (src/Access.ts).",
                    ),
                  )
                : Effect.succeed(value.clientSecret),
            ),
          ),
        },
      },
    });
  }),
);
