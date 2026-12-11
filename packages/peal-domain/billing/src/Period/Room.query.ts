import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { initialCustomer } from "../Customer/CustomerState.ts";
import { isClosed, payingIncludedOf, standingOf } from "../Customer/Entitlements.ts";
import { Meter, Units } from "../Meter.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { boundOf, reasonOf } from "./Bound.ts";
import { LimitReason } from "./LimitReached.rejection.ts";
import { Period } from "./Period.aggregate.ts";
import { CalendarMonth, endOf, periodId } from "./Period.id.ts";
import { initialPeriod } from "./PeriodState.ts";

/**
 * Whether a meter has room for one more unit in a month (the current
 * one), for a workspace's customer, without claiming it: what a model asks
 * before it starts what the meter counts later (a boost, whose ads are counted once a month while
 * they run). `paused` says why one more unit would be refused, as
 * `LimitReached` would, and when the month resets; null when it would be
 * granted, and on a server that does not bill. Internal: only the
 * in-process InternalApi serves it.
 */
export class Room extends Domain.Query(
  "Room",
  {
    input: {
      workspaceId: WorkspaceId,
      meter: Meter,
      /** The current month (UTC), as a claim would name it. */
      month: CalendarMonth,
    },
    success: Schema.Struct({
      paused: Schema.NullOr(
        Schema.Struct({
          reason: LimitReason,
          allowed: Units,
          used: Units,
          resetsAt: Schema.DateTimeUtc,
        }),
      ),
    }),
    middleware: [Pricing],
  },
  {
    description:
      "Whether one more unit of a meter would be granted this month for a workspace's customer, without claiming it: null, or why it would be refused and when the month resets.",
  },
) {}

export const RoomLive = Room.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;
    const customers = yield* Customer;
    const periods = yield* Period;
    return Effect.fn(function* ({ workspaceId, meter, month }) {
      const terms = yield* CurrentTerms;
      if (terms._tag === "Unmetered") return { paused: null };
      const { customerId } = yield* workspaces.get(Workspace.ref(workspaceId));
      const customer =
        customerId === null ? initialCustomer : yield* customers.get(Customer.ref(customerId));
      const period =
        customerId === null
          ? initialPeriod
          : yield* periods.get(Period.ref(periodId(customerId, month)));
      const standing = standingOf(customer);
      const bound = boundOf(
        terms.card,
        meter,
        standing,
        customer,
        period,
        payingIncludedOf(terms.card, customer, month, meter),
      );
      const used = period.meters[meter].used;
      // A customer closed with its paying workspace grants nothing more.
      if (isClosed(customer))
        return {
          paused: {
            reason: "paymentMethodRequired" as const,
            allowed: 0,
            used,
            resetsAt: endOf(month),
          },
        };
      if (bound === undefined || used + 1 <= bound.most) return { paused: null };
      return {
        paused: {
          reason: reasonOf(bound, standing),
          allowed: bound.most,
          used,
          resetsAt: endOf(month),
        },
      };
    });
  }),
);
