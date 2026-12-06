import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { liftedKeptUntil } from "../Retention.ts";
import { BanMark, isCoveredByLift } from "./BanMark.ts";
import { ExpireStaffDay, StaffDayExpired } from "./ExpireStaffDay.command.ts";
import { RecordStaffEntry, StaffEntryRecorded } from "./RecordStaffEntry.command.ts";
import { HeldBanReleased, ReleaseHeldBan } from "./ReleaseHeldBan.command.ts";
import { StaffBook, staffBookOf } from "./StaffBook.id.ts";

/**
 * The staff's audit log of one UTC day and one retention kind
 * (`StaffBook`): a book per day, so no instance grows past a day, and a
 * book past its retention goes whole. Bans and their lifting are kept in
 * a book of their own, as they are kept five years, the rest one; a book
 * that holds a ban until lifted stays while that ban holds (`held`), then
 * five years from its latest lifting (`lastLifted`): a deadline that
 * fires before then, its day's or an earlier lifting's, records nothing.
 * The lifting's own deadline fires a day after that, so a clock a little
 * behind never makes it record nothing.
 */
export class StaffDay extends Domain.Aggregate(
  "StaffDay",
  {
    id: StaffBook,
    state: Schema.Struct({
      entries: Schema.Int,
      expired: Schema.Boolean,
      held: Schema.Array(Schema.String),
      heldAt: Schema.optionalKey(Schema.Record(Schema.String, BanMark)),
      lastLifted: Schema.optionalKey(CalendarDay),
    }),
    initial: { entries: 0, expired: false, held: [] },
    commands: [RecordStaffEntry, ExpireStaffDay, ReleaseHeldBan],
    keyOf: (command) =>
      command._tag === "RecordStaffEntry" ? staffBookOf(command.day, command.action) : command.book,
    decide: {
      RecordStaffEntry: (s, cmd) => [
        StaffEntryRecorded.make({
          staffId: cmd.staffId,
          action: cmd.action,
          reason: cmd.reason,
          result: cmd.result,
          refusal: cmd.refusal,
          surface: cmd.surface,
          targets: cmd.targets,
          requestId: cmd.requestId,
          entriesAfter: s.entries + 1,
          ...(cmd.untilLifted === undefined ? {} : { untilLifted: cmd.untilLifted }),
        }),
      ],
      // A ban until lifted that still holds keeps its book, and so does one lifted less than five years ago.
      ExpireStaffDay: (s, _, { now }) =>
        s.expired ||
        s.held.length > 0 ||
        (s.lastLifted !== undefined && DateTime.isLessThan(now, liftedKeptUntil(s.lastLifted)))
          ? []
          : [StaffDayExpired.make()],
      ReleaseHeldBan: (s, cmd) =>
        s.held.includes(cmd.userId) &&
        isCoveredByLift(cmd.book, s.heldAt?.[cmd.userId], {
          liftedOn: cmd.liftedOn,
          ...(cmd.liftedAt === undefined ? {} : { at: cmd.liftedAt }),
          ...(cmd.liftedSeq === undefined ? {} : { seq: cmd.liftedSeq }),
        })
          ? [HeldBanReleased.make({ userId: cmd.userId, liftedOn: cmd.liftedOn })]
          : [],
    },
    evolve: {
      StaffEntryRecorded: (s, e, envelope) => {
        if (e.action !== "accountsStaff.ban" || e.result !== "success" || e.untilLifted !== true) {
          return { ...s, entries: e.entriesAfter };
        }
        const users = e.targets.flatMap((target) => (target.type === "user" ? [target.id] : []));
        if (users.length === 0) return { ...s, entries: e.entriesAfter };
        const mark: BanMark = { at: envelope.at, seq: envelope.seq };
        const heldAt: Record<string, BanMark> = { ...s.heldAt };
        const held = [...s.held];
        for (const userId of users) {
          if (!held.includes(userId)) held.push(userId);
          heldAt[userId] = mark;
        }
        return { ...s, entries: e.entriesAfter, held, heldAt };
      },
      StaffDayExpired: (s) => ({ ...s, expired: true }),
      HeldBanReleased: (s, e) => {
        const held = s.held.filter((userId) => userId !== e.userId);
        let heldAt: Record<string, BanMark> | undefined;
        if (s.heldAt !== undefined) {
          const { [e.userId]: _, ...rest } = s.heldAt;
          if (Object.keys(rest).length > 0) heldAt = rest;
        }
        const lastLifted =
          e.liftedOn === undefined || (s.lastLifted !== undefined && s.lastLifted >= e.liftedOn)
            ? s.lastLifted
            : e.liftedOn;
        return {
          entries: s.entries,
          expired: s.expired,
          held,
          ...(heldAt === undefined ? {} : { heldAt }),
          ...(lastLifted === undefined ? {} : { lastLifted }),
        };
      },
    },
    invariants: {
      NeverNegative: (s) => s.entries >= 0,
    },
  },
  { description: "The staff's audit log of one UTC day." },
) {}
