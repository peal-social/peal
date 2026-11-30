import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { FreeSlot, SlotFreed } from "./FreeSlot.command.ts";
import { SlotId } from "./Slot.id.ts";
import { SlotHeld } from "./SlotHeld.event.ts";

export const SlotState = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Held", { postId: PostId }),
]);
export type SlotState = typeof SlotState.Type;

/**
 * One time of a queue, keyed by the queue and the instant: the value a
 * post placed in a queue holds alone. Every decision that places a post
 * reads it, so two posts asking for one slot cannot both get it.
 */
export class Slot extends Domain.Aggregate(
  "Slot",
  {
    id: SlotId,
    state: SlotState,
    initial: { _tag: "Free" },
    events: [SlotHeld],
    commands: [FreeSlot],
    keyOf: (command) => command.slotId,
    decide: {
      FreeSlot: (slot, cmd) =>
        slot._tag === "Held" && slot.postId === cmd.postId ? [new SlotFreed({ postId: cmd.postId })] : [],
    },
    evolve: {
      SlotHeld: (_, e) => ({ _tag: "Held" as const, postId: e.postId }),
      SlotFreed: () => ({ _tag: "Free" as const }),
    },
  },
  { description: "One time of a queue, and the post that holds it." },
) {}
