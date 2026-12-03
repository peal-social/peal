import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Cents } from "../Meter.ts";
import { Period } from "./Period.aggregate.ts";
import { periodOf } from "./Period.id.ts";
import { PeriodState, chargeOf, initialPeriod, withCount } from "./PeriodState.ts";
import { applied } from "./Report.ts";

/**
 * A customer's usage of one month, meter by meter, and what it bills past
 * what is included: the billing page's meters. Money is the paying
 * workspace's business, so only its members read it.
 */
export class Usage extends Domain.View(
  "Usage",
  {
    from: [Period],
    key: Period,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ ...PeriodState.fields, charge: Cents }),
    initial: { ...initialPeriod, charge: 0 },
    evolve: {
      PeriodOpened: (v) => ({ ...v, opened: true }),
      UsageClaimed: (v, e) => {
        const next = withCount(v, e.meter, applied(v.meters[e.meter], e));
        return { ...next, charge: chargeOf(next) };
      },
      UsageReturned: (v, e) => {
        const next = withCount(v, e.meter, applied(v.meters[e.meter], e));
        return { ...next, charge: chargeOf(next) };
      },
      UsageForgiven: (v, e) => {
        const next = withCount(v, e.meter, {
          ...applied(v.meters[e.meter], e),
          forgiven: e.forgivenAfter,
        });
        return { ...next, charge: chargeOf(next) };
      },
      PeriodClosed: (v) => ({ ...v, closed: true }),
    },
  },
  {
    description:
      "A customer's usage of one month (`<customer>.<YYYY-MM>`), meter by meter: units used, units billed past what is included, and what they cost in US dollar cents. Needs billing:read in the workspace that pays.",
  },
) {}

/** A member of the paying workspace with billing:read. */
export const UsageLive = Usage.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith("billing:read", periodOf(request.key.id).customerId);
    }),
  ),
);
