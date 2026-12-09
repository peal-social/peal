import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Resend from "peal-stacks-providers/Resend/Providers";
import { account } from "./src/Account.ts";
import { accountSettings, readAccountSecrets } from "./src/Settings.ts";
import { Account, accountStage } from "./src/Stack.ts";

/**
 * The Account stack, one stage (`peal`): what Peal's whole Cloudflare
 * account shares. Deploy it before any Environment stage, which reads its
 * outputs. The account is the one the deploying Alchemy profile signs in
 * to; secrets come from `.env` or the process environment (AGENTS.md).
 */
export default Account.make(
  {
    providers: Cloudflare.providers().pipe(Layer.provideMerge(Resend.providers())),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.DotEnv(), Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    // Any other stage would adopt the account's resources a second time.
    const { stage } = yield* Alchemy.Stack;
    if (stage !== accountStage) {
      return yield* Effect.die(
        new Error(
          `The Account stack has one stage, "${accountStage}", not "${stage}": pass --stage ${accountStage}.`,
        ),
      );
    }
    const secrets = yield* readAccountSecrets;
    return yield* account(accountSettings, secrets);
  }),
);
