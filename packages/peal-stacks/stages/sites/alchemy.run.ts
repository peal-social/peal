import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Command from "alchemy/Command";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Account, accountStage } from "peal-stacks-account/Stack";
import { Environment } from "peal-stacks-environment/Stack";
import { PlainSettings, ProtonPassSecrets } from "./src/Secrets.ts";
import { isSiteStage, siteSettings, siteStages } from "./src/Settings.ts";
import { sites } from "./src/Sites.ts";
import { Sites } from "./src/Stack.ts";

/**
 * The Sites stack: one stage per environment (`sandbox`, `production`),
 * deploying `peal-site`, `peal-docs`, `peal-blog` (D1 + R2 + KV), and
 * `SitePulse` (`/pulse/site/e/`) on Cloudflare Workers with state in
 * Cloudflare's encrypted store.
 */
export default Sites.make(
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Command.providers()),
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
    if (!isSiteStage(stage)) {
      return yield* Effect.die(
        new Error(
          `The Sites stack has the stages ${siteStages.join(" and ")}, not "${stage}": pass --stage.`,
        ),
      );
    }
    const account = yield* Account.stage[accountStage];
    const environment = yield* Environment.stage[stage];
    return yield* sites(siteSettings[stage], {
      zoneId: account.zoneId,
      docsTurnstile: environment.docsTurnstile,
    });
  }),
);
