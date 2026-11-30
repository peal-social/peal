import * as Domain from "@alchemy.run/domain";
import { Hold } from "./Hold.aggregate.ts";

/** Removes a hold whose five years are over: its events, its state and its row in the index. */
export class DropHold extends Domain.Rewrite(
  "DropHold",
  { of: Hold, delete: true },
  { description: "Removes a closed account's hold once its five years are over." },
) {}
