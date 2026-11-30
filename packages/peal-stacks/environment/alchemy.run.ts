import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import { Account } from "peal-stacks-account/Stack";

import { environment } from "./src/Environment.ts";
import {
  environmentSettings,
  environmentStages,
  isEnvironmentStage,
} from "./src/Settings.ts";
import { Environment } from "./src/Stack.ts";

/**
 * The Environment stack: one stage per environment, `sandbox` and
 * `production`, which differ by their settings alone (src/Settings.ts). It
 * reads the Account stack's `peal` stage, deployed first. Any other stage
 * is refused, so a deploy without `--stage` makes nothing.
 */
export default Environment.make(
  {
    providers: Cloudflare.providers(),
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
    return yield* environment(environmentSettings[stage], account);
  })
);
