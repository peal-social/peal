import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { ShortCode } from "../Link/Link.id.ts";

/** One link's book for one UTC day: `${code}.${YYYY-MM-DD}`. */
export const ClickDayId = Schema.String.pipe(Schema.brand("ClickDayId"));
export type ClickDayId = typeof ClickDayId.Type;

export const clickDayId = (code: ShortCode, day: CalendarDay): ClickDayId =>
  ClickDayId.make(`${code}.${day}`);

export interface ClickDayParts {
  readonly code: ShortCode;
  readonly day: CalendarDay;
}

/** The code and the day a book is for. A code holds no `.`, so the first one splits them. */
export const splitClickDayId = (id: string): ClickDayParts => {
  const split = id.indexOf(".");
  return { code: ShortCode.make(id.slice(0, split)), day: CalendarDay.make(id.slice(split + 1)) };
};
