import { CalendarDay } from "peal-domain-shared/CalendarDay";
import * as Schema from "effect/Schema";
import { ShortCode } from "../ShortLink/ShortLink.id.ts";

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
