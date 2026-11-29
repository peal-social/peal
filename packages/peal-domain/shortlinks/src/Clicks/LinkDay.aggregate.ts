import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ShortCode } from "../ShortCode.ts";
import { CalendarDay } from "./clickRange.ts";
import { CountVisit, VisitCounted } from "./CountVisit.command.ts";

/** One link's book for one UTC day: `${code}.${YYYY-MM-DD}`. */
export const LinkDayId = Schema.String.pipe(Schema.brand("LinkDayId"));
export type LinkDayId = typeof LinkDayId.Type;

export const linkDayId = (code: ShortCode, day: CalendarDay): LinkDayId =>
  LinkDayId.make(`${code}.${day}`);

/** The code and the day a book is for. A code holds no `.`, so the first one splits them. */
export const linkDayOf = (id: string): { readonly code: ShortCode; readonly day: CalendarDay } => {
  const split = id.indexOf(".");
  return { code: ShortCode.make(id.slice(0, split)), day: CalendarDay.make(id.slice(split + 1)) };
};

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
