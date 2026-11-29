import * as Domain from "@alchemy.run/domain";
import { LogDay } from "./LogDay.aggregate.ts";

/** Removes a day's book whose retention has ended, and everything built from it. */
export class DropLogDay extends Domain.Rewrite(
  "DropLogDay",
  { of: LogDay, delete: true },
  { description: "Removes a day's audit log book once its retention has ended." },
) {}
