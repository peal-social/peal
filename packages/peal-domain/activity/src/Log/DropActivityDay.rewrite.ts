import * as Domain from "@alchemy.run/domain";
import { ActivityDay } from "./ActivityDay.aggregate.ts";

/** Removes a day's book whose retention has ended, and everything built from it. */
export class DropActivityDay extends Domain.Rewrite(
  "DropActivityDay",
  { of: ActivityDay, delete: true },
  { description: "Removes a day's activity book once its retention has ended." },
) {}
