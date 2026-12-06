import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import { member, staff } from "peal-domain-shared/Actor";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { AuditLogs, AuditLogsHandlers } from "../src/AuditLogs.model.ts";
import { MemoryEntryIndex } from "../src/EntryIndex.ts";
import { InvalidCursor } from "../src/List.query.ts";
import { BanHeld, BanHold, BanLifted } from "../src/Staff/BanHold.aggregate.ts";
import { ExpireStaffDay } from "../src/Staff/ExpireStaffDay.command.ts";
import { RecordStaffEntry, StaffEntryRecorded } from "../src/Staff/RecordStaffEntry.command.ts";
import { HeldBanReleased } from "../src/Staff/ReleaseHeldBan.command.ts";
import { StaffBook } from "../src/Staff/StaffBook.id.ts";
import { StaffDay } from "../src/Staff/StaffDay.aggregate.ts";
import { StaffEntries } from "../src/Staff/StaffEntries.query.ts";
import { MemoryStaffIndex } from "../src/Staff/StaffIndex.ts";

// The staff's own audit log: every command staff sent, with their reason,
// kept a year. Synthetic ids only.

const day = CalendarDay.make("2026-11-20");
const book = StaffDay.ref(StaffBook.make(day));
const bans = StaffDay.ref(StaffBook.make(`${day}.bans`));
const disable = "shortLinksStaff.disableLink";
const requireMethod = "billingStaff.requirePaymentMethod";

const story = Story.make(AuditLogs, {
  layer: AuditLogsHandlers.pipe(Layer.provide([MemoryEntryIndex, MemoryStaffIndex])),
});

const entry = (
  action: string,
  requestId: string,
  target: { type: string; id: string },
  staffId = "staff-7",
) => ({
  staffId,
  action,
  reason: "Reported as phishing",
  result: "success" as const,
  refusal: null,
  surface: "internal" as const,
  targets: [target],
  requestId,
});
const record = (
  action: string,
  requestId: string,
  target: { type: string; id: string },
  at = day,
  staffId?: string,
) => RecordStaffEntry.make({ day: at, ...entry(action, requestId, target, staffId) });

const hold = BanHold.ref("user-1");

const link = { type: "link", id: "abc123" };
const customer = { type: "customer", id: "ws-1" };

describe("the staff's audit log", () => {
  it.effect(
    "each command staff sent is kept once with its reason, and staff list them newest first, by who or by what",
    () =>
      story(
        Story.clock("2026-11-20T09:00:00Z"),
        Story.when(record(disable, "req-1", link), { commandId: "req-1" }),
        Story.then(
          book,
          StaffEntryRecorded.make({ ...entry(disable, "req-1", link), entriesAfter: 1 }),
        ),
        // A retried request, under the same command id, is kept once.
        Story.when(record(disable, "req-1", link), { commandId: "req-1" }),
        Story.then(book),
        Story.clock("2026-11-20T10:00:00Z"),
        Story.when(record(requireMethod, "req-2", customer, day, "staff-8"), {
          commandId: "req-2",
        }),
        Story.then(
          book,
          StaffEntryRecorded.make({
            ...entry(requireMethod, "req-2", customer, "staff-8"),
            entriesAfter: 2,
          }),
        ),
        Story.provide(CurrentActor, staff("staff-7")),
        Story.query(StaffEntries, {}, [
          { requestId: "req-2", staffId: "staff-8", action: requireMethod },
          { requestId: "req-1", staffId: "staff-7", reason: "Reported as phishing" },
        ]),
        Story.query(StaffEntries, { staffId: "staff-7" }, [{ requestId: "req-1" }]),
        Story.query(StaffEntries, { targetId: "ws-1" }, [{ requestId: "req-2" }]),
        Story.query(StaffEntries, {}, [{ requestId: "req-2" }], { take: 1 }),
        Story.query(StaffEntries, {}, undefined, { after: "not-a-cursor" }),
        Story.rejected(InvalidCursor.make()),
      ),
  );

  it.effect("only staff read it, never a workspace's owner", () =>
    story(
      Story.when(record(disable, "req-1", link), { commandId: "req-1" }),
      Story.then(
        book,
        StaffEntryRecorded.make({ ...entry(disable, "req-1", link), entriesAfter: 1 }),
      ),
      Story.provide(CurrentActor, member("ws-1", ["audit-logs:read"])),
      Story.query(StaffEntries, {}),
      Story.rejected(StaffOnly.make()),
    ),
  );

  it.effect("a day's book goes a year and a day after it, with its entries", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.when(record(disable, "req-1", link), { commandId: "req-1" }),
      Story.then(
        book,
        StaffEntryRecorded.make({ ...entry(disable, "req-1", link), entriesAfter: 1 }),
      ),
      Story.provide(CurrentActor, staff("staff-7")),
      Story.clock("2027-11-20T23:59:00Z"),
      Story.then(book),
      Story.query(StaffEntries, {}, (page) => assert.strictEqual(page.entries.length, 1)),
      Story.clock("2027-11-21T00:00:00Z"),
      Story.then(book),
      Story.state(book, { entries: 0, expired: false }),
      Story.query(StaffEntries, {}, []),
    ),
  );

  it.effect(
    "a ban and its lifting are kept five years in a book of their own, while the day's other entries go after a year",
    () =>
      story(
        Story.clock("2026-11-20T09:00:00Z"),
        Story.when(record("accountsStaff.ban", "req-1", { type: "user", id: "user-1" }), {
          commandId: "req-1",
        }),
        Story.then(
          bans,
          StaffEntryRecorded.make({
            ...entry("accountsStaff.ban", "req-1", { type: "user", id: "user-1" }),
            entriesAfter: 1,
          }),
        ),
        Story.when(record("accountsStaff.impersonate", "req-2", { type: "user", id: "user-2" }), {
          commandId: "req-2",
        }),
        Story.then(
          book,
          StaffEntryRecorded.make({
            ...entry("accountsStaff.impersonate", "req-2", { type: "user", id: "user-2" }),
            entriesAfter: 1,
          }),
        ),
        Story.when(record("accountsStaff.unban", "req-3", { type: "user", id: "user-1" }), {
          commandId: "req-3",
        }),
        Story.then(
          bans,
          StaffEntryRecorded.make({
            ...entry("accountsStaff.unban", "req-3", { type: "user", id: "user-1" }),
            entriesAfter: 2,
          }),
        ),
        Story.then(
          hold,
          BanLifted.make({
            books: [],
            liftedOn: day,
            liftedAt: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
            liftedSeq: 2,
          }),
        ),
        Story.provide(CurrentActor, staff("staff-7")),
        Story.query(StaffEntries, {}, (page) => assert.strictEqual(page.entries.length, 3)),
        Story.clock("2027-11-21T00:00:00Z"),
        Story.then(book),
        Story.query(StaffEntries, {}, [{ requestId: "req-3" }, { requestId: "req-1" }]),
        Story.clock("2031-11-20T23:59:00Z"),
        Story.then(bans),
        Story.query(StaffEntries, { targetId: "user-1" }, (page) =>
          assert.strictEqual(page.entries.length, 2),
        ),
        Story.clock("2031-11-21T00:00:00Z"),
        Story.then(bans),
        Story.state(bans, { entries: 0, expired: false, held: [] }),
        Story.query(StaffEntries, {}, []),
      ),
  );

  it.effect("a ban until lifted is kept while it holds, then five years from its lifting", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.when(
        RecordStaffEntry.make({
          day,
          ...entry("accountsStaff.ban", "req-1", { type: "user", id: "user-1" }),
          untilLifted: true,
        }),
        {
          commandId: "req-1",
        },
      ),
      Story.then(
        bans,
        StaffEntryRecorded.make({
          ...entry("accountsStaff.ban", "req-1", { type: "user", id: "user-1" }),
          entriesAfter: 1,
          untilLifted: true,
        }),
      ),
      Story.then(
        hold,
        BanHeld.make({
          book: StaffBook.make(`${day}.bans`),
          at: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
          seq: 1,
        }),
      ),
      // Five years on, the ban still holds: its book stays.
      Story.clock("2031-11-22T00:00:00Z"),
      Story.state(bans, (s) => assert.deepStrictEqual([s.expired, s.held], [false, ["user-1"]])),
      Story.provide(CurrentActor, staff("staff-7")),
      Story.query(StaffEntries, { targetId: "user-1" }, [{ requestId: "req-1" }]),
      // Lifted in 2032: the ban's book goes five years and a day after.
      Story.clock("2032-03-01T09:00:00Z"),
      Story.when(
        record(
          "accountsStaff.unban",
          "req-2",
          { type: "user", id: "user-1" },
          CalendarDay.make("2032-03-01"),
        ),
        { commandId: "req-2" },
      ),
      Story.then(
        StaffDay.ref(StaffBook.make("2032-03-01.bans")),
        StaffEntryRecorded.make({
          ...entry("accountsStaff.unban", "req-2", { type: "user", id: "user-1" }),
          entriesAfter: 1,
        }),
      ),
      Story.then(
        hold,
        BanLifted.make({
          books: [StaffBook.make(`${day}.bans`)],
          liftedOn: CalendarDay.make("2032-03-01"),
          liftedAt: DateTime.makeUnsafe("2032-03-01T09:00:00Z"),
          liftedSeq: 1,
        }),
      ),
      Story.then(
        bans,
        HeldBanReleased.make({ userId: "user-1", liftedOn: CalendarDay.make("2032-03-01") }),
      ),
      Story.clock("2037-03-01T23:00:00Z"),
      Story.state(bans, (s) => assert.deepStrictEqual([s.expired, s.held], [false, []])),
      Story.clock("2037-03-02T00:00:00Z"),
      Story.state(bans, { entries: 0, expired: false, held: [] }),
    ),
  );

  it.effect(
    "bans lifted before their book's five years are up keep it five years from the latest lifting, not from its day",
    () =>
      story(
        Story.clock("2026-11-20T09:00:00Z"),
        Story.when(
          RecordStaffEntry.make({
            day,
            ...entry("accountsStaff.ban", "req-1", { type: "user", id: "user-1" }),
            untilLifted: true,
          }),
          {
            commandId: "req-1",
          },
        ),
        Story.then(
          bans,
          StaffEntryRecorded.make({
            ...entry("accountsStaff.ban", "req-1", { type: "user", id: "user-1" }),
            entriesAfter: 1,
            untilLifted: true,
          }),
        ),
        Story.then(
          hold,
          BanHeld.make({
            book: StaffBook.make(`${day}.bans`),
            at: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
            seq: 1,
          }),
        ),
        Story.when(
          RecordStaffEntry.make({
            day,
            ...entry("accountsStaff.ban", "req-2", { type: "user", id: "user-2" }),
            untilLifted: true,
          }),
          {
            commandId: "req-2",
          },
        ),
        Story.then(
          bans,
          StaffEntryRecorded.make({
            ...entry("accountsStaff.ban", "req-2", { type: "user", id: "user-2" }),
            entriesAfter: 2,
            untilLifted: true,
          }),
        ),
        Story.then(
          BanHold.ref("user-2"),
          BanHeld.make({
            book: StaffBook.make(`${day}.bans`),
            at: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
            seq: 2,
          }),
        ),
        // The first ban lifted in 2027, the second in 2028.
        Story.clock("2027-03-01T09:00:00Z"),
        Story.when(
          record(
            "accountsStaff.unban",
            "req-3",
            { type: "user", id: "user-1" },
            CalendarDay.make("2027-03-01"),
          ),
          { commandId: "req-3" },
        ),
        Story.then(
          hold,
          BanLifted.make({
            books: [StaffBook.make(`${day}.bans`)],
            liftedOn: CalendarDay.make("2027-03-01"),
            liftedAt: DateTime.makeUnsafe("2027-03-01T09:00:00Z"),
            liftedSeq: 1,
          }),
        ),
        Story.then(
          bans,
          HeldBanReleased.make({ userId: "user-1", liftedOn: CalendarDay.make("2027-03-01") }),
        ),
        Story.clock("2028-03-01T09:00:00Z"),
        Story.when(
          record(
            "accountsStaff.unban",
            "req-4",
            { type: "user", id: "user-2" },
            CalendarDay.make("2028-03-01"),
          ),
          { commandId: "req-4" },
        ),
        Story.then(
          BanHold.ref("user-2"),
          BanLifted.make({
            books: [StaffBook.make(`${day}.bans`)],
            liftedOn: CalendarDay.make("2028-03-01"),
            liftedAt: DateTime.makeUnsafe("2028-03-01T09:00:00Z"),
            liftedSeq: 1,
          }),
        ),
        Story.then(
          bans,
          HeldBanReleased.make({ userId: "user-2", liftedOn: CalendarDay.make("2028-03-01") }),
        ),
        // Five years after the book's day, and after the first lifting: it stays.
        Story.clock("2031-11-22T00:00:00Z"),
        Story.state(bans, (s) => assert.deepStrictEqual([s.entries, s.expired], [2, false])),
        Story.clock("2032-03-02T00:00:00Z"),
        Story.state(bans, (s) => assert.deepStrictEqual([s.entries, s.expired], [2, false])),
        // Five years and a day after the second lifting, it goes.
        Story.clock("2033-03-01T23:00:00Z"),
        Story.state(bans, (s) => assert.deepStrictEqual([s.entries, s.expired], [2, false])),
        Story.clock("2033-03-02T00:00:00Z"),
        Story.state(bans, (s) => assert.strictEqual(s.entries, 0)),
      ),
  );

  it.effect(
    "the lifting's deadline, fired by a runner whose clock is a little behind, still ends the book",
    () =>
      story(
        Story.given(
          bans,
          StaffEntryRecorded.make({
            ...entry("accountsStaff.ban", "req-1", { type: "user", id: "user-1" }),
            entriesAfter: 1,
            untilLifted: true,
          }),
          HeldBanReleased.make({ userId: "user-1", liftedOn: CalendarDay.make("2027-03-01") }),
        ),
        // Before five years from the lifting: kept.
        Story.clock("2032-02-29T23:00:00Z"),
        Story.when(ExpireStaffDay.make({ book: StaffBook.make(`${day}.bans`) })),
        Story.then(bans),
        // Due at 2032-03-02T00:00, fired while the runner reads a minute earlier: it goes, and is removed.
        Story.clock("2032-03-01T23:59:00Z"),
        Story.when(ExpireStaffDay.make({ book: StaffBook.make(`${day}.bans`) })),
        Story.state(bans, (s) => assert.strictEqual(s.entries, 0)),
      ),
  );
});
