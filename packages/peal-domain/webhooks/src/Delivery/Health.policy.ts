import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ReportAttempt, type Verdict } from "../Endpoint/ReportAttempt.command.ts";
import { Reporting } from "../Endpoint/Reporting.decision.ts";
import { isGone, isSuccess, type Outcome } from "../Receivers.external.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { AttemptRecorded, DeliveryAbandoned } from "./RecordAttempt.command.ts";

const verdictOf = (outcome: Outcome): Verdict => {
  if (isSuccess(outcome)) return "succeeded";
  if (isGone(outcome)) return "gone";
  return "failed";
};

/**
 * Whenever an attempt is recorded, or a delivery abandoned for a secret
 * that no longer opens, report it to the endpoint. The command id names
 * the attempt, so a policy that runs twice reports it once. A delivery
 * abandoned because its endpoint is disabled or its event expired tells
 * it nothing.
 */
export class Health extends Domain.Policy(
  "Health",
  { from: Delivery, on: [AttemptRecorded, DeliveryAbandoned] },
  {
    description:
      "Reports each attempt to its endpoint, which may disable it or tell its workspace.",
  },
) {}

export const HealthLive = Health.toLayer(
  Effect.gen(function* () {
    const deliveries = yield* Delivery;
    const reporting = yield* Reporting;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (
        event._tag === "DeliveryAbandoned" &&
        (event.reason === "endpointDisabled" || event.reason === "eventExpired")
      )
        return;
      const delivery = yield* deliveries.get(source);
      if (delivery._tag !== "Open") return;
      const report =
        event._tag === "AttemptRecorded"
          ? {
              at: event.attempt.at,
              verdict: verdictOf(event.attempt.outcome),
              final: event.status._tag === "Failed",
            }
          : { at: event.at, verdict: "unsigned" as const, final: true };
      yield* reporting.send(
        ReportAttempt.make({
          endpointId: delivery.endpointId,
          workspaceId: delivery.workspaceId,
          deliveryId: source.id,
          ...report,
        }),
        { commandId: `report:${envelope.stream}:${envelope.seq}` },
      );
    });
  }),
);
