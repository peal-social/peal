import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { FreeSlot, SlotFreed } from "./FreeSlot.command.ts";
import { Lane, laneLimits } from "./Limits.ts";
import { serverSlots, SlotsId } from "./Slots.id.ts";
import { SlotTaken, TakeSlot } from "./TakeSlot.command.ts";

const Held = Schema.Struct({ lane: Lane, until: Schema.DateTimeUtc });

export const SlotsState = Schema.Struct({ held: Schema.Record(Schema.String, Held) });
export type SlotsState = typeof SlotsState.Type;

/** How many slots of a lane are held now, leaving out those past their time. */
export const heldNow = (state: SlotsState, lane: Lane, now: DateTime.Utc): number =>
  Object.values(state.held).filter(
    (held) => held.lane === lane && DateTime.isGreaterThan(held.until, now),
  ).length;

/** Whether one more slot of the lane is free, for the whole server or one workspace. */
export const freeIn = (id: SlotsId, state: SlotsState, lane: Lane, now: DateTime.Utc): boolean =>
  heldNow(state, lane, now) <
  (id === serverSlots ? laneLimits[lane].server : laneLimits[lane].workspace);

/**
 * The slots a scope holds of each lane: the old server's in-memory
 * semaphores, given a home every runner shares. The server's instance
 * takes every request that holds a slot, one at a time; a slot frees when
 * its holder ends, or by itself at its time.
 */
export class Slots extends Domain.Aggregate("Slots", {
  id: SlotsId,
  state: SlotsState,
  initial: { held: {} },
  commands: [TakeSlot, FreeSlot],
  keyOf: (cmd) => cmd.slotsId,
  decide: {
    TakeSlot: (slots, cmd, { id, now }) =>
      slots.held[cmd.holder] !== undefined || !freeIn(id, slots, cmd.lane, now)
        ? []
        : [SlotTaken.make({ holder: cmd.holder, lane: cmd.lane, until: cmd.until })],
    FreeSlot: (slots, cmd) =>
      slots.held[cmd.holder] === undefined ? [] : [SlotFreed.make({ holder: cmd.holder })],
  },
  evolve: {
    SlotTaken: (s, e, { at }) => ({
      held: {
        // Forget what is past its time, so the record stays small.
        ...Object.fromEntries(
          Object.entries(s.held).filter(([, held]) => DateTime.isGreaterThan(held.until, at)),
        ),
        [e.holder]: { lane: e.lane, until: e.until },
      },
    }),
    SlotFreed: (s, e) => ({
      held: Object.fromEntries(Object.entries(s.held).filter(([holder]) => holder !== e.holder)),
    }),
  },
  reply: {
    TakeSlot: (_, events) => ({ taken: events.length > 0 }),
  },
}) {}
