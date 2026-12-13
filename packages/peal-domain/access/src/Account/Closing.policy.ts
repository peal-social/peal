import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "./Account.aggregate.ts";
import { AccountClosing } from "./CloseAccount.command.ts";
import { ClosingId, closingIdOf, ForgetAccount } from "./ForgetAccount.saga.ts";

/**
 * Whenever a person asks to close their account, forget them across every
 * model: one run per closing, named after its `AccountClosing`, so the
 * same event delivered again starts nothing new, and a closing asked again
 * after a refusal runs. Only the account's current closing starts: one
 * that ended, or that a later one replaced, starts nothing. An account
 * closing since before runs were named after their closing, asked again,
 * starts anew only once the run keyed by its user id is no longer running.
 */
export class Closing extends Domain.Policy(
  "Closing",
  { from: Account, on: [AccountClosing] },
  { description: "Starts the forgetting of a person who closes their account." },
) {}

export const ClosingLive = Closing.toLayer(
  Effect.gen(function* () {
    const runs = yield* ForgetAccount;
    const accounts = yield* Account;

    return Effect.fn(function* ({ source, envelope }) {
      const account = yield* accounts.get(source);
      if (account._tag !== "Closing" || account.closing !== envelope.seq) return;
      const earlier = yield* runs.get(ClosingId.make(source.id)).status;
      if (earlier._tag === "Running") return;
      yield* runs.start(closingIdOf(source.id, envelope.seq), { userId: source.id });
    });
  }),
);
