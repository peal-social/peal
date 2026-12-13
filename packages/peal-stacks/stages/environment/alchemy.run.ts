import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as Stripe from "@alchemy.run/stripe";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { Account } from "peal-stacks-account/Stack";
import { catalogue } from "./src/Catalogue.ts";
import { environment } from "./src/Environment.ts";
import { environmentSettings, environmentStages, isEnvironmentStage } from "./src/Settings.ts";
import { sshConnector } from "./src/SshConnector.ts";
import { Environment } from "./src/Stack.ts";

/**
 * The Environment stack: one stage per environment, `sandbox` and
 * `production`, which differ by their settings alone (src/Settings.ts). It
 * reads the Account stack's `peal` stage, deployed first. Any other stage
 * is refused, so a deploy without `--stage` makes nothing. Where the
 * environment has SSH's own tunnel, it also runs that tunnel's connector
 * on the server's engine, over SSH (src/SshConnector.ts). When
 * `STRIPE_API_KEY` is supplied, it also manages the Stripe rate-card
 * catalogue, tax settings, customer portal, and webhooks (`src/Catalogue.ts`).
 */
export default Environment.make(
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Docker.providers()).pipe(
      Layer.provideMerge(Stripe.providers()),
    ),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.DotEnv(), Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (!isEnvironmentStage(stage)) {
      return yield* Effect.die(
        new Error(
          `The Environment stack has the stages ${environmentStages.join(" and ")}, not "${stage}": pass --stage.`,
        ),
      );
    }
    const account = yield* Account.stage.peal;
    const settings = environmentSettings[stage];
    const outputs = yield* environment(settings, account);
    if (settings.sshTunnel !== "none") {
      yield* sshConnector(settings, outputs.sshTunnelToken);
    }
    const stripeKey = yield* Config.option(Config.Redacted("STRIPE_API_KEY")).pipe(Effect.orDie);
    const hasStripe = Option.isSome(stripeKey) && Redacted.value(stripeKey.value).trim() !== "";
    const billing = hasStripe ? yield* catalogue(settings) : undefined;

    return { ...outputs, billing };
  }),
);
