import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "./Account.aggregate.ts";
import { AccountClosing } from "./CloseAccount.command.ts";
import { closingIdOf, ForgetAccount } from "./ForgetAccount.saga.ts";

/**
 * Whenever a person asks to close their account, forget them across every
 * model: one run per closing, named after its `AccountClosing`, so the
 * same event delivered again starts nothing new, and a closing asked again
 * after a refusal runs.
 */
export class Closing extends Domain.Policy(
  "Closing",
  { from: Account, on: [AccountClosing] },
  { description: "Starts the forgetting of a person who closes their account." },
) {}

export const ClosingLive = Closing.toLayer(
  Effect.gen(function* () {
    const runs = yield* ForgetAccount;
    return Effect.fn(function* ({ source, envelope }) {
      yield* runs.start(closingIdOf(source.id, envelope.seq), { userId: source.id });
    });
  }),
);
