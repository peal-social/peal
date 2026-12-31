import type { SampleQueueSlot } from "./WorkspaceData.ts";

const WEEK_FROM_MONDAY = [1, 2, 3, 4, 5, 6, 0] as const;

/** The day the slot form starts on: the first one of the week without a slot at `time`. */
export const firstFreeQueueDay = (slots: readonly SampleQueueSlot[], time: string): number =>
  WEEK_FROM_MONDAY.find(
    (day) => !slots.some((slot) => slot.dayOfWeek === day && slot.time === time),
  ) ?? 1;
