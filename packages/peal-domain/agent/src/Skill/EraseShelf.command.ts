import * as Domain from "@alchemy.run/domain";
import { DeskId } from "../Desk.id.ts";

/** A person's own skills in a workspace are erased: the shelf is removed next. */
export class ShelfErased extends Domain.Event("ShelfErased", {}) {}

/**
 * Erase a person's own skills in a workspace, for the workspace's erasure
 * or the person's closing account. Internal: the server sends it, named
 * after the desk. Never refused.
 */
export class EraseShelf extends Domain.Command(
  "EraseShelf",
  {
    input: { deskId: DeskId },
    events: [ShelfErased],
  },
  { description: "Erases a person's own skills in a workspace, for an erasure." },
) {}
