import type { Component } from "effect/ui";
import { RangeCalendar as KitRangeCalendar } from "effect/ui/kit";

export { KitRangeCalendar as RangeCalendar };
import {
  CalendarCell,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarMonthGrid,
  CalendarNav,
  CalendarNext,
  CalendarPrevious,
  CalendarRoot,
  CalendarWeekday,
} from "#ui/calendar";

export type RangeCalendarParts = Component.Headless.Parts<typeof KitRangeCalendar>;
export type RangeCalendarMonthParts = RangeCalendarParts["months"][number];

export const RangeCalendarRoot = CalendarRoot;
export const RangeCalendarNav = CalendarNav;
export const RangeCalendarPrevious = CalendarPrevious;
export const RangeCalendarNext = CalendarNext;
export const RangeCalendarHeading = CalendarHeading;
export const RangeCalendarGrid = CalendarGrid;
export const RangeCalendarWeekday = CalendarWeekday;
export const RangeCalendarCell = CalendarCell;
export const RangeCalendarDay = CalendarDay;
export const RangeCalendarMonthGrid = CalendarMonthGrid;
