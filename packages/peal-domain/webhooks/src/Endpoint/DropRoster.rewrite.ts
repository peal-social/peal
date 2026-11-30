import * as Domain from "@alchemy.run/domain";
import { Roster } from "./Roster.aggregate.ts";

/** Removes an erased workspace's roster, and the list members read from it. */
export class DropRoster extends Domain.Rewrite(
  "DropRoster",
  { of: Roster, delete: true },
  { description: "Removes the roster of an erased workspace." },
) {}
