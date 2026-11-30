import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SlotsId } from "./Slots.id.ts";

/** A holder gave its slot back. */
export class SlotFreed extends Domain.Event("SlotFreed", { holder: Schema.String }) {}

/** Give a holder's slot back. Never refused; freeing one not held does nothing. */
export class FreeSlot extends Domain.Command(
  "FreeSlot",
  {
    input: { slotsId: SlotsId, holder: Schema.String },
    events: [SlotFreed],
  },
  { description: "Gives a holder's slot back." },
) {}
