import * as Domain from "@alchemy.run/domain";
import { StaffBook } from "./StaffBook.id.ts";

/** A book of the staff's audit log is past its retention: it is removed next. */
export class StaffDayExpired extends Domain.Event("StaffDayExpired", {}) {}

/**
 * The deadline of a book of the staff's audit log, scheduled when it gets
 * its first entry. Never refused, so it can be scheduled.
 */
export class ExpireStaffDay extends Domain.Command(
  "ExpireStaffDay",
  { input: { book: StaffBook }, events: [StaffDayExpired] },
  { description: "Marks a book of the staff's audit log as past its retention, so it is removed." },
) {}
