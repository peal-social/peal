import * as Domain from "@alchemy.run/domain";
import { PostId } from "peal-domain-shared/Post.id";
import { SlotId } from "./Slot.id.ts";

/** The post that held the slot no longer goes out at its time. */
export class SlotFreed extends Domain.Event("SlotFreed", { postId: PostId }) {}

/**
 * Free a slot a post no longer holds: it was moved, taken back to draft,
 * rejected or cancelled. Sent by the `Release` policy. A slot another post
 * holds stays its, so a late or repeated release frees nothing.
 */
export class FreeSlot extends Domain.Command(
  "FreeSlot",
  { input: { slotId: SlotId, postId: PostId }, events: [SlotFreed] },
  { description: "Frees a queue's slot the post no longer holds. A slot another post holds stays its." },
) {}
