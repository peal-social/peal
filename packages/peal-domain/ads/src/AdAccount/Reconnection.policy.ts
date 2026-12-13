import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { AdAccount } from "./AdAccount.aggregate.ts";
import { Connection } from "./Connection.aggregate.ts";
import { RejectToken } from "./RejectToken.command.ts";

/**
 * Whenever a boost fails because the network refused its connection's
 * token, the connection waits for its person: told once, its accounts not
 * read again until they sign in again.
 */
export class Reconnection extends Domain.Policy(
  "Reconnection",
  { from: Boost, on: [BoostFailed] },
  {
    description:
      "Marks a connection for its person to sign in again when a boost found its token refused.",
  },
) {}

export const ReconnectionLive = Reconnection.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const accounts = yield* AdAccount;
    const connections = yield* Connection;

    return Effect.fn(function* ({ source, event }) {
      if (event.reason !== "reconnectNeeded") return;
      const boost = yield* boosts.get(source);
      if (boost._tag !== "Asked") return;
      const account = yield* accounts.get(boost.order.adAccountId);
      if (account._tag !== "Connected") return;
      yield* connections.send(RejectToken.make({ connectionId: account.connectionId }));
    });
  }),
);
