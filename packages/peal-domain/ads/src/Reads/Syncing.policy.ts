import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { AdAccountConnected } from "../AdAccount/ConnectAdAccount.command.ts";
import { Insights } from "./Insights.ts";

/**
 * Whenever a workspace connects an ad account, or connects it again, put it
 * on the server's sweep, due at once: its campaigns and numbers are read on
 * the next run. Scheduling an account already due sooner moves nothing, so
 * the policy may run twice.
 */
export class Syncing extends Domain.Policy(
  "Syncing",
  { from: AdAccount, on: [AdAccountConnected] },
  { description: "Puts each ad account on the sweep that reads its campaigns once it is connected." },
) {}

export const SyncingLive = Syncing.toLayer(
  Effect.gen(function* () {
    const insights = yield* Insights;
    return Effect.fn(function* ({ source, event, envelope }) {
      yield* insights.schedule(event.workspaceId, source.id, new Date(DateTime.toEpochMillis(envelope.at)));
    });
  }),
);
