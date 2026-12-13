import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { BoostStarted, BoostUnconfirmed } from "../Placement/EndCall.command.ts";
import { Boost } from "./Boost.aggregate.ts";
import { BoostFailed } from "./BoostFailed.event.ts";
import { BoostCompleted } from "./CompleteBoost.command.ts";
import { BoostPaused } from "./PauseBoost.command.ts";
import { BoostResumed } from "./ResumeBoost.command.ts";
import { BoostStopped } from "./StopBoost.command.ts";

/**
 * Whenever a boost starts, may be spending, fails, is stopped or
 * completes, tell the workspace's endpoints, its owners and whoever asked
 * for it, keyed by the event. Never who it is shown to, for or paid by.
 */
export class Announcing extends Domain.Policy(
  "Announcing",
  {
    from: Boost,
    on: [
      BoostStarted,
      BoostUnconfirmed,
      BoostFailed,
      BoostStopped,
      BoostCompleted,
      BoostPaused,
      BoostResumed,
    ],
  },
  { description: "Tells the webhooks and notifications what became of a boost." },
) {}

export const AnnouncingLive = Announcing.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const boost = yield* boosts.get(source);
      if (boost._tag !== "Asked") return;
      const { order } = boost;
      const change = (() => {
        switch (event._tag) {
          case "BoostStarted":
            return "started" as const;
          case "BoostUnconfirmed":
            return "unconfirmed" as const;
          case "BoostFailed":
            return "failed" as const;
          case "BoostStopped":
            return "stopped" as const;
          case "BoostCompleted":
            return "completed" as const;
          case "BoostPaused":
            return "paused" as const;
          case "BoostResumed":
            return "resumed" as const;
        }
      })();
      yield* announcements.announce({
        _tag: "BoostChanged",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: order.workspaceId,
        occurredAt: envelope.at,
        change,
        boostId: source.id,
        postId: order.postId,
        adAccountId: order.adAccountId,
        budget: {
          amount: order.budget.amount,
          kind: order.budget._tag === "Daily" ? "daily" : "total",
        },
        committed: boost.committed,
        currency: order.currency,
        endsAt: order.endsAt,
        reason: event._tag === "BoostFailed" ? event.reason : null,
        requestedBy: order.requestedBy,
      });
    });
  }),
);
