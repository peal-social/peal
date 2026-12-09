import * as Cloudflare from "@alchemy.run/cloudflare";
import * as ProtonPass from "@alchemy.run/proton-pass";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import { account } from "./src/Account.ts";
import { accountSettings, readAccountSecrets } from "./src/Settings.ts";
import { Account, accountStage } from "./src/Stack.ts";

/**
 * The Account stack, one stage (`peal`): what Peal's whole Cloudflare
 * account shares. Deploy it before any Environment stage, which reads its
 * outputs. The account is the one the deploying Alchemy profile signs in
 * to. Its secrets are the fields of one item in the owner's Proton Pass
 * vault, read through `pass-cli` (signed in with `pass-cli login`) into the
 * stack's config and nowhere else; a variable set in the shell wins.
 */
export default Account.make(
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
    secrets: [ProtonPass.Item({ vault: "Peal", item: `Account stack · ${accountStage}` })],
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
