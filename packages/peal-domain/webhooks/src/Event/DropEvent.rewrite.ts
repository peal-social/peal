import * as Domain from "@alchemy.run/domain";
import { Event } from "./Event.aggregate.ts";

/** Removes an event past its retention, or of an erased workspace. */
export class DropEvent extends Domain.Rewrite(
  "DropEvent",
  { of: Event, delete: true },
  { description: "Removes an event whose retention ended, or whose workspace was erased." },
) {}
