import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
        yield* Match.valueTags(event, {
          BoostRequested: (e) =>
            index.insert({
              boostId: key.id,
              workspaceId: e.order.workspaceId,
              adAccountId: e.order.adAccountId,
              postId: e.order.postId,
              status: "Requested",
              committed: e.committed,
              currency: e.order.currency,
              startsAt: e.order.startsAt,
              endsAt: e.order.endsAt,
              requestedAt: envelope.at,
            }),
          BoostStarted: () => index.update(key.id, { status: "Active" }),
          BoostUnconfirmed: () => index.update(key.id, { status: "Unconfirmed" }),
          BoostFailed: () => index.update(key.id, { status: "Failed", committed: 0 }),
          BoostCompleted: () => index.update(key.id, { status: "Completed" }),
          BoostPaused: () => index.update(key.id, { status: "Paused" }),
          BoostResumed: () => index.update(key.id, { status: "Active" }),
          BoostStopped: (e) => index.update(key.id, { status: "Stopped", committed: e.committed }),
        });
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
