import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { BoostStarted, BoostUnconfirmed } from "../Placement/EndCall.command.ts";
import { Boost } from "./Boost.aggregate.ts";
import { BoostFailed } from "./BoostFailed.event.ts";
import { BoostIndex } from "./BoostIndex.ts";
import { BoostCompleted } from "./CompleteBoost.command.ts";
import { BoostPaused } from "./PauseBoost.command.ts";
import { BoostRequested } from "./RequestBoost.command.ts";
import { BoostResumed } from "./ResumeBoost.command.ts";
import { BoostStopped } from "./StopBoost.command.ts";

/** Every workspace's boosts, one row each, in the index outside the model. */
export class BoostLedger extends Domain.Projection(
  "BoostLedger",
  {
    from: [Boost],
    key: Boost,
    on: [
      BoostRequested,
      BoostStarted,
      BoostUnconfirmed,
      BoostFailed,
      BoostCompleted,
      BoostStopped,
      BoostPaused,
      BoostResumed,
    ],
  },
  {
    description:
      "Every workspace's boosts and where each stands, for the list of a workspace's boosts.",
  },
) {}

/**
 * Writes each boost once, then the status each later event leaves it in.
 * Every write sets a value, so a replay leaves the same row.
 */
export const BoostLedgerLive = BoostLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* BoostIndex;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        switch (event._tag) {
          case "BoostRequested":
            yield* index.insert({
              boostId: key.id,
              workspaceId: event.order.workspaceId,
              adAccountId: event.order.adAccountId,
              postId: event.order.postId,
              status: "Requested",
              committed: event.committed,
              currency: event.order.currency,
              startsAt: event.order.startsAt,
              endsAt: event.order.endsAt,
              requestedAt: envelope.at,
            });
            break;
          case "BoostStarted":
            yield* index.update(key.id, { status: "Active" });
            break;
          case "BoostUnconfirmed":
            yield* index.update(key.id, { status: "Unconfirmed" });
            break;
          case "BoostFailed":
            yield* index.update(key.id, { status: "Failed", committed: 0 });
            break;
          case "BoostCompleted":
            yield* index.update(key.id, { status: "Completed" });
            break;
          case "BoostPaused":
            yield* index.update(key.id, { status: "Paused" });
            break;
          case "BoostResumed":
            yield* index.update(key.id, { status: "Active" });
            break;
          case "BoostStopped":
            yield* index.update(key.id, { status: "Stopped", committed: event.committed });
            break;
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
