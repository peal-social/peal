import * as Domain from "@alchemy.run/domain";
import { Shelf } from "./Shelf.aggregate.ts";

/** Removes an erased shelf: every skill a person kept for themself in a workspace, and the views' copies. */
export class DropShelf extends Domain.Rewrite(
  "DropShelf",
  { of: Shelf, delete: true },
  { description: "Removes a person's own skills in a workspace, once erased." },
) {}
