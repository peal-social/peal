import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { Action, EntryResult, Reason, Surface, Targets } from "../Entry.ts";

const staffEntry = {
  /** The staff member, by their user id. */
  staffId: Schema.NonEmptyString,
  action: Action,
  /** Why they acted, in their words; null for a command that takes none. */
  reason: Schema.NullOr(StaffReason),
  result: EntryResult,
  /** The tag of the rejection that refused it; null on a success, or a failure of the server's own. */
  refusal: Reason,
  surface: Surface,
  targets: Targets,
  requestId: Schema.NullOr(Schema.NonEmptyString),
  /** A ban with no end, until staff lift it: its book is kept while it holds, then five years. Absent: false. */
  untilLifted: Schema.optionalKey(Schema.Boolean),
};

/**
 * A command one of the server's staff sent was answered. `entriesAfter`
 * is how many the day's book holds with it.
 */
export class StaffEntryRecorded extends Domain.Event("StaffEntryRecorded", {
  ...staffEntry,
  entriesAfter: Schema.Int,
}) {}

/**
 * Keep one command a staff member sent, with the reason they gave, in the
 * staff's audit log, on the book of the day it was answered. Sent with the
 * request's id as its command id, so a retry records once. Never refused.
 */
export class RecordStaffEntry extends Domain.Command(
  "RecordStaffEntry",
  {
    input: { day: CalendarDay, ...staffEntry },
    events: [StaffEntryRecorded],
  },
  {
    description:
      "Keeps one command a staff member sent in the staff's audit log: who, why, which action on which targets, and how it ended. Never refused.",
  },
) {}
