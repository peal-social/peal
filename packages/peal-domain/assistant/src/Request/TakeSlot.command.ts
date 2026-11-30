import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Lane } from "./Limits.ts";
import { SlotsId } from "./Slots.id.ts";

/** A holder took one slot of a lane, until `until` at the latest. */
export class SlotTaken extends Domain.Event("SlotTaken", {
  holder: Schema.String,
  lane: Lane,
  until: Schema.DateTimeUtc,
}) {}

/**
 * Take a slot of a lane for a holder (a generation), until a time: past it,
 * the slot frees by itself, so a holder whose process died holds nothing
 * for long. Never refused: `taken` says whether a slot was free, and a
 * holder that holds one already keeps it.
 */
export class TakeSlot extends Domain.Command(
  "TakeSlot",
  {
    input: { slotsId: SlotsId, holder: Schema.String, lane: Lane, until: Schema.DateTimeUtc },
    events: [SlotTaken],
    reply: { taken: Schema.Boolean },
  },
  { description: "Takes a slot of a lane for a holder until a time, if one is free." },
) {}
