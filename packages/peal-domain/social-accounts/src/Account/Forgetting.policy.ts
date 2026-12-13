import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "./Account.aggregate.ts";
import { DropAccount } from "./DropAccount.rewrite.ts";
import { AccountForgotten } from "./ForgetAccount.command.ts";

/**
 * Whenever an account is forgotten, remove it: its events, its state and
 * the views' copies go, its platform id and profile with them. The rewrite
 * id names the account, so a redelivered event removes it once.
 */
export class Forgetting extends Domain.Policy(
  "Forgetting",
  { from: Account, on: [AccountForgotten] },
  { description: "Removes an account once it is forgotten, with its platform id and profile." },
) {}

export const ForgettingLive = Forgetting.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;

    return Effect.fn(function* ({ source }) {
      yield* accounts
        .rewrite(source, DropAccount.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
