import * as Domain from "@alchemy.run/domain";
import { StaffDay } from "./StaffDay.aggregate.ts";

/** Removes a day's book of the staff's audit log whose retention has ended, and everything built from it. */
export class DropStaffDay extends Domain.Rewrite(
  "DropStaffDay",
  { of: StaffDay, delete: true },
  { description: "Removes a day's book of the staff's audit log once its retention has ended." },
) {}
