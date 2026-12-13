import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Announcements } from "../Announcements.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { AllowanceReached } from "./AllowanceReached.event.ts";
import { Period } from "./Period.aggregate.ts";
import { SpendCapUsed } from "./SpendCapUsed.event.ts";

/**
 * Whenever a customer's month reaches an allowance or a share of a spend
 * cap, tell each workspace it pays for, keyed by the event. A period's id
 * is `<customer>.<YYYY-MM>`, the customer its founding workspace.
 */
export class Thresholding extends Domain.Policy(
  "Thresholding",
  { from: Period, on: [AllowanceReached, SpendCapUsed] },
  {
    description:
      "Tells the members who manage billing that an allowance or a spend cap was reached.",
  },
) {}

export const ThresholdingLive = Thresholding.toLayer(
  Effect.gen(function* () {
    const customers = yield* Customer;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const customerId = WorkspaceId.make(source.id.slice(0, source.id.lastIndexOf(".")));
      const customer = yield* customers.get(customerId);
      const eventId = `${envelope.stream}:${envelope.seq}`;
      yield* Effect.forEach(
        customer.workspaces,
        (workspaceId) =>
          announcements.announce(
            event._tag === "AllowanceReached"
              ? {
                  _tag: "AllowanceReached",
                  eventId,
                  workspaceId,
                  occurredAt: envelope.at,
                  meter: event.meter,
                  allowed: event.allowed,
                  resetsAt: event.resetsAt,
                }
              : {
                  _tag: "SpendCapUsed",
                  eventId,
                  workspaceId,
                  occurredAt: envelope.at,
                  group: event.group,
                  percent: event.percent,
                  cap: event.cap,
                  resetsAt: event.resetsAt,
                },
          ),
        { concurrency: 1, discard: true },
      );
    });
  }),
);
