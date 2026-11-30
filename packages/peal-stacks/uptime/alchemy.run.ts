import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { Environment } from "peal-stacks-environment/Stack";
import { Servers } from "peal-stacks-servers/Stack";
import { providers } from "./src/Providers.ts";
import { uptimeSettings } from "./src/Settings.ts";
import { Uptime, uptimeStage } from "./src/Stack.ts";
import { uptime } from "./src/Uptime.ts";

/**
 * The Uptime stack: Gatus, the public status page and Caddy, on the
 * sandbox's server (the Servers stack's `sandbox` stage), watching
 * production and the sandbox from outside. One stage, `peal`; its state is
 * in Cloudflare's encrypted store. It reads the sandbox's uptime service
 * token from the Environment stack, and its alerting credentials from the
 * operator's environment at deploy (AGENTS.md).
 */
export default Uptime.make(
  {
    providers: providers(),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.DotEnv(), Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (stage !== uptimeStage) {
      return yield* Effect.die(new Error(`The Uptime stack has one stage, ${uptimeStage}, not "${stage}": pass --stage.`));
    }
    const server = yield* Servers.stage.sandbox;
    const sandbox = yield* Environment.stage.sandbox;
    // PEAL_UPTIME_DOCKER_HOST names the engine another way (an SSH alias);
    // otherwise the server's address, as the Servers stack gives it.
    const configured = yield* Config.option(Config.String("PEAL_UPTIME_DOCKER_HOST"));
    const host =
      configured._tag === "Some"
        ? configured.value
        : server.address.pipe(Output.map((address) => `ssh://ops@${Redacted.value(address)}`));
    const token = sandbox.uptimeAccessToken;
    return yield* uptime(uptimeSettings, {
      host,
      accessTokens: {
        sandbox: {
          clientId: token.pipe(
            Output.mapEffect((value) =>
              value === undefined ? Effect.die(new Error("The sandbox has no uptime token.")) : Effect.succeed(value.clientId),
            ),
          ),
          clientSecret: token.pipe(
            Output.mapEffect((value) =>
              value?.clientSecret === undefined
                ? Effect.die(new Error("The sandbox's uptime token has no secret in the Environment stack's state: rotate it (src/Access.ts)."))
                : Effect.succeed(value.clientSecret),
            ),
          ),
        },
      },
    });
  }),
);
