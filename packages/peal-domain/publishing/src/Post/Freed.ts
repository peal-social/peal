import * as Schema from "effect/Schema";
import { SlotId } from "../Queue/Slot.id.ts";
import { Month } from "../Schedule/Schedule.ts";

/**
 * What a post let go of when it stopped going out at a time: the queue's
 * slot it held, and the month whose allowance it took. The `Release`
 * policy gives each back.
 */
export const Freed = Schema.Struct({ slot: Schema.NullOr(SlotId), month: Schema.NullOr(Month) });
export type Freed = typeof Freed.Type;

export const nothingFreed: Freed = { slot: null, month: null };
