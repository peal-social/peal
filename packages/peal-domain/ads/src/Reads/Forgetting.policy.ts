import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { AdAccountDisconnected } from "../AdAccount/DisconnectAdAccount.command.ts";
import { Insights } from "./Insights.ts";

/**
 * Whenever a workspace disconnects an ad account, forget what was read of
 * it: its campaigns and days. What its boosts committed stays on the
 * network account's ceiling, and the boosts stay, as records of money
 * spent. Forgetting twice forgets nothing more.
 */
export class Forgetting extends Domain.Policy(
  "Forgetting",
  { from: AdAccount, on: [AdAccountDisconnected] },
  { description: "Forgets what was read of an ad account once it is disconnected." },
) {}

export const ForgettingLive = Forgetting.toLayer(
  Effect.gen(function* () {
    const insights = yield* Insights;

    return Effect.fn(function* ({ source }) {
      yield* insights.forget(source.id);
    });
  }),
);
