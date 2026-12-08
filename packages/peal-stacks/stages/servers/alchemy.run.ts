import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Hetzner from "@alchemy.run/hetzner";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { providers } from "./src/Dedibox/Providers.ts";
import { providers as hostProviders } from "./src/Host/Providers.ts";
import { ProtonPassSecrets } from "./src/Secrets.ts";
import { servers } from "./src/Servers.ts";
import { isServerStage, serverSettings, serverStages } from "./src/Settings.ts";
import { Servers } from "./src/Stack.ts";

/**
 * The Servers stack: one stage per server, `sandbox` (Hetzner Cloud) and
 * `production` (a Dedibox), which differ by their settings alone
 * (src/Settings.ts). Its state is in Cloudflare's encrypted store, beside
 * the Environment stack's, where the App stack reads it. Any other stage is
 * refused, so a deploy without `--stage` touches nothing. Each provider
 * reads its credential when an operation first runs: Hetzner's token from
 * the Alchemy profile, the Dedibox key from `SCW_SECRET_KEY`; the host's
 * configuration signs in with the operator's own `ssh`.
 */
export default Servers.make(
  {
    providers: Layer.mergeAll(providers(), hostProviders(), Hetzner.providers()),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.DotEnv(), ProtonPassSecrets, Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (!isServerStage(stage)) {
      return yield* Effect.die(
        new Error(
          `The Servers stack has the stages ${serverStages.join(" and ")}, not "${stage}": pass --stage.`,
        ),
      );
    }
    return yield* servers(serverSettings[stage]);
  }),
);
