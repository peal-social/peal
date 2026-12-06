import * as InMemory from "@alchemy.run/domain/InMemory";
import { VaultTest } from "@alchemy.run/domain/Vault";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { AuditLogs, AuditLogsHandlers } from "../src/AuditLogs.model.ts";
import { MemoryEntryIndex } from "../src/EntryIndex.ts";
import { BanHold, HoldBan, LiftBan } from "../src/Staff/BanHold.aggregate.ts";
import { RecordStaffEntry } from "../src/Staff/RecordStaffEntry.command.ts";
import { ReleaseHeldBan } from "../src/Staff/ReleaseHeldBan.command.ts";
import { StaffBook } from "../src/Staff/StaffBook.id.ts";
import { StaffDay } from "../src/Staff/StaffDay.aggregate.ts";
import { MemoryStaffIndex } from "../src/Staff/StaffIndex.ts";

const userTarget = { type: "user", id: "user-1" };

const banEntry = (day: CalendarDay, requestId: string) =>
  RecordStaffEntry.make({
    day,
    staffId: "staff-7",
    action: "accountsStaff.ban",
    reason: "Reported as phishing",
    result: "success",
    refusal: null,
    surface: "internal",
    targets: [userTarget],
    requestId,
    untilLifted: true,
  });

const unbanEntry = (day: CalendarDay, requestId: string) =>
  RecordStaffEntry.make({
    day,
    staffId: "staff-7",
    action: "accountsStaff.unban",
    reason: "Appeal accepted",
    result: "success",
    refusal: null,
    surface: "internal",
    targets: [userTarget],
    requestId,
  });

const makeHarness = (initialIso: string) => {
  let nowMs = Date.parse(initialIso);
  const platform = InMemory.make({
    manual: true,
    now: () => nowMs,
  });
  const layer = AuditLogs.layer(
    AuditLogsHandlers.pipe(Layer.provide([MemoryEntryIndex, MemoryStaffIndex])),
  ).pipe(Layer.provide(Layer.mergeAll(platform.layer, VaultTest)));
  return {
    layer,
    control: platform.control,
    setClock: (iso: string) => {
      nowMs = Date.parse(iso);
    },
  };
};

describe("ban hold ordering across days and same-day re-bans", () => {
  it.effect("releases day 1 when day 2's LiftBan arrives at BanHold before day 1's HoldBan", () => {
    const d1 = CalendarDay.make("2026-11-20");
    const d2 = CalendarDay.make("2026-11-21");
    const d1Book = StaffBook.make(`${d1}.bans`);
    const harness = makeHarness("2026-11-20T09:00:00Z");

    return Effect.gen(function* () {
      const days = yield* StaffDay;
      const holds = yield* BanHold;

      // Day 1 ban commits on StaffDay(D1.bans) (marking user-1 held immediately),
      // while D2's BanHolding partition delivers LiftBan to BanHold before D1's HoldBan arrives.
      yield* days.send(banEntry(d1, "req-1"), { commandId: "req-1" });
      harness.setClock("2026-11-21T09:00:00Z");
      yield* holds.send(
        LiftBan.make({
          userId: "user-1",
          liftedOn: d2,
          at: DateTime.makeUnsafe("2026-11-21T09:00:00Z"),
          seq: 1,
        }),
        { commandId: "lift:d2" },
      );

      // Now D1's queued BanHolding runs and sends HoldBan(D1.bans) to BanHold.
      yield* harness.control.drain;

      const holdState = yield* holds.get(BanHold.ref("user-1"));
      assert.deepStrictEqual(holdState.books, []);

      const day1BeforeExpiry = yield* days.get(StaffDay.ref(d1Book));
      assert.deepStrictEqual(day1BeforeExpiry.held, []);
      assert.strictEqual(day1BeforeExpiry.lastLifted, d2);

      // Five years and a day after the lifting on D2, D1's book expires and is removed.
      harness.setClock("2031-11-22T00:00:00Z");
      yield* harness.control.drain;

      const day1AfterExpiry = yield* days.get(StaffDay.ref(d1Book));
      assert.strictEqual(day1AfterExpiry.entries, 0);
      assert.deepStrictEqual(day1AfterExpiry.held, []);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect(
    "same-day Ban 1 -> Unban 1 -> Ban 2 keeps the book held when Unban 1's ReleaseHeldBan arrives after Ban 2",
    () => {
      const d1 = CalendarDay.make("2026-11-20");
      const d2 = CalendarDay.make("2032-03-01");
      const d1Book = StaffBook.make(`${d1}.bans`);
      const harness = makeHarness("2026-11-20T09:00:00Z");

      return Effect.gen(function* () {
        const days = yield* StaffDay;
        const holds = yield* BanHold;

        // All three commit on D1 (even at the same millisecond) before policies drain.
        yield* days.send(banEntry(d1, "req-ban-1"), { commandId: "req-ban-1" });
        yield* days.send(unbanEntry(d1, "req-unban-1"), { commandId: "req-unban-1" });
        yield* days.send(banEntry(d1, "req-ban-2"), { commandId: "req-ban-2" });

        // Drain: BanHolding sends HoldBan(1), LiftBan(2) -> ReleaseHeldBan(2), HoldBan(3).
        // ReleaseHeldBan(2) arrives at StaffDay after Ban 2 (seq 3) is already committed.
        yield* harness.control.drain;

        const day1State = yield* days.get(StaffDay.ref(d1Book));
        assert.deepStrictEqual(day1State.held, ["user-1"]);

        const holdState = yield* holds.get(BanHold.ref("user-1"));
        assert.deepStrictEqual(holdState.books, [d1Book]);

        // Past five years from D1, Ban 2 is still active so D1's book must not expire.
        harness.setClock("2031-11-22T00:00:00Z");
        yield* harness.control.drain;

        const day1StillHeld = yield* days.get(StaffDay.ref(d1Book));
        assert.strictEqual(day1StillHeld.entries, 3);
        assert.strictEqual(day1StillHeld.expired, false);
        assert.deepStrictEqual(day1StillHeld.held, ["user-1"]);

        // Once Ban 2 is finally lifted in 2032, D1's book is released and goes five years after.
        harness.setClock("2032-03-01T09:00:00Z");
        yield* days.send(unbanEntry(d2, "req-unban-2"), { commandId: "req-unban-2" });
        yield* harness.control.drain;

        const day1Released = yield* days.get(StaffDay.ref(d1Book));
        assert.deepStrictEqual(day1Released.held, []);
        assert.strictEqual(day1Released.lastLifted, d2);

        harness.setClock("2037-03-02T00:00:00Z");
        yield* harness.control.drain;

        const day1Expired = yield* days.get(StaffDay.ref(d1Book));
        assert.strictEqual(day1Expired.entries, 0);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "cross-day Ban 1 (D1) -> Unban 1 (D2) -> Ban 2 (D3) releases D1 without releasing D3 when D3 arrives first",
    () => {
      const d1 = CalendarDay.make("2026-11-20");
      const d2 = CalendarDay.make("2026-11-21");
      const d3 = CalendarDay.make("2026-11-22");
      const d1Book = StaffBook.make(`${d1}.bans`);
      const d3Book = StaffBook.make(`${d3}.bans`);
      const harness = makeHarness("2026-11-22T09:00:00Z");

      return Effect.gen(function* () {
        const days = yield* StaffDay;
        const holds = yield* BanHold;

        // D3's Ban 2 commits and its HoldBan arrives at BanHold first.
        yield* days.send(banEntry(d3, "req-3"), { commandId: "req-3" });
        yield* harness.control.drain;

        // Now D2's late LiftBan arrives at BanHold, followed by D1's late HoldBan.
        yield* holds.send(
          LiftBan.make({
            userId: "user-1",
            liftedOn: d2,
            at: DateTime.makeUnsafe("2026-11-21T09:00:00Z"),
            seq: 1,
          }),
          { commandId: "lift:d2" },
        );
        yield* holds.send(
          HoldBan.make({
            userId: "user-1",
            book: d1Book,
            at: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
            seq: 1,
          }),
          { commandId: "hold:d1" },
        );
        yield* harness.control.drain;

        const day3 = yield* days.get(StaffDay.ref(d3Book));
        assert.deepStrictEqual(day3.held, ["user-1"]);

        const holdState = yield* holds.get(BanHold.ref("user-1"));
        assert.deepStrictEqual(holdState.books, [d3Book]);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "legacy HoldBan, LiftBan and ReleaseHeldBan payloads without at/seq remain compatible",
    () => {
      const d1 = CalendarDay.make("2026-11-20");
      const d2 = CalendarDay.make("2026-11-21");
      const d1Book = StaffBook.make(`${d1}.bans`);
      const harness = makeHarness("2026-11-20T09:00:00Z");

      return Effect.gen(function* () {
        const days = yield* StaffDay;
        const holds = yield* BanHold;

        yield* days.send(banEntry(d1, "req-1"), { commandId: "req-1" });
        // Legacy HoldBan and LiftBan without optional at/seq fields.
        yield* holds.send(LiftBan.make({ userId: "user-1", liftedOn: d2 }), {
          commandId: "legacy-lift",
        });
        yield* holds.send(HoldBan.make({ userId: "user-1", book: d1Book }), {
          commandId: "legacy-hold",
        });
        yield* harness.control.drain;

        const day1 = yield* days.get(StaffDay.ref(d1Book));
        assert.deepStrictEqual(day1.held, []);
        assert.strictEqual(day1.lastLifted, d2);

        // Legacy ReleaseHeldBan without liftedAt/liftedSeq still releases a same-day hold.
        yield* days.send(banEntry(d1, "req-2"), { commandId: "req-2" });
        yield* days.send(ReleaseHeldBan.make({ book: d1Book, userId: "user-1", liftedOn: d1 }), {
          commandId: "legacy-release",
        });
        const day1Released = yield* days.get(StaffDay.ref(d1Book));
        assert.deepStrictEqual(day1Released.held, []);
      }).pipe(Effect.provide(harness.layer));
    },
  );
});
