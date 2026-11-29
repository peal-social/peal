import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ShortCode } from "../ShortLink/ShortLink.id.ts";
import { CalendarDay } from "peal-domain-shared/CalendarDay";

/** A counted visit followed the link on its day; `clicksAfter` is the day's count with it. */
export class VisitCounted extends Domain.Event("VisitCounted", { clicksAfter: Schema.Int }) {}

/** Count one visit of a short link on a UTC day. Never refused. */
export class CountVisit extends Domain.Command(
  "CountVisit",
  {
    input: { code: ShortCode, day: CalendarDay },
    events: [VisitCounted],
  },
  {
    description:
      "Counts one visit of a short link on a UTC day. The redirect sends it for a counted visit only; it is never refused.",
  },
) {}
