import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Day } from "./Day.aggregate.ts";

const Counts = Schema.Record(Schema.String, Schema.Int);

/**
 * What a pool's day counted, each workspace apart: the day's quota, what
 * billing metered, and what each workspace asked its own providers. What
 * the server's status route and billing's usage reports read. Counts only.
 * Internal: no middleware, so only the in-process InternalApi serves it.
 */
export class Usage extends Domain.View(
  "Usage",
  {
    from: [Day],
    key: Day,
    state: Schema.Struct({ daily: Counts, metered: Counts, own: Counts }),
    initial: { daily: {}, metered: {}, own: {} },
    evolve: {
      DayCounted: (s, e) => {
        const kind = e.regime;
        return {
          ...s,
          [kind]: { ...s[kind], [e.workspaceId]: (s[kind][e.workspaceId] ?? 0) + e.units },
        };
      },
      UnitsReturned: (s, e) => ({
        ...s,
        daily: {
          ...s.daily,
          [e.workspaceId]: Math.max(0, (s.daily[e.workspaceId] ?? 0) - e.units),
        },
      }),
    },
  },
  {
    description:
      "What a pool's day counted, by workspace: the quota, the metered requests and the own providers'.",
  },
) {}
