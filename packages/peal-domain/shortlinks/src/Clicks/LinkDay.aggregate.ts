import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CountVisit, VisitCounted } from "./CountVisit.command.ts";
import { LinkDayId, linkDayId } from "./LinkDay.id.ts";

/**
 * How many counted visits one short link had on one UTC day: a book per
 * period, so no instance grows past a day, and a day past retention can go
 * whole.
 */
export class LinkDay extends Domain.Aggregate(
  "LinkDay",
  {
    id: LinkDayId,
    state: Schema.Struct({ clicks: Schema.Int }),
    initial: { clicks: 0 },
    commands: [CountVisit],
    keyOf: (command) => linkDayId(command.code, command.day),
    decide: {
      CountVisit: (s) => [new VisitCounted({ clicksAfter: s.clicks + 1 })],
    },
    evolve: {
      VisitCounted: (_, e) => ({ clicks: e.clicksAfter }),
    },
    invariants: {
      NeverNegative: (s) => s.clicks >= 0,
    },
  },
  { description: "How many counted visits one short link had on one UTC day." },
) {}
