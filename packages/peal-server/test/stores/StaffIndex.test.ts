import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  MemoryStaffIndex,
  StaffIndex,
  type StaffRow,
} from "peal-domain-audit-logs/Staff/StaffIndex";
import { DrizzleStaffIndex } from "../../src/AuditLogs/DrizzleStaffIndex.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite, run against every implementation of the port, so the memory
// index the stories use and the Postgres one cannot drift apart. The
// staff's log is one for the whole server: each case filters by a staff
// id or a target of its own, as other runs share the database.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<StaffIndex>, boolean]> = [
  ["memory", MemoryStaffIndex, true],
  ["drizzle", DrizzleStaffIndex(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const rowOf = (
  staffId: string,
  id: string,
  at: string,
  over: Partial<StaffRow> = {},
): StaffRow => ({
  id,
  day: at.slice(0, 10),
  occurredAt: DateTime.makeUnsafe(at),
  staffId,
  action: "shortLinksStaff.disableLink",
  reason: "Reported as phishing",
  result: "success",
  refusal: null,
  surface: "internal",
  targets: [],
  requestId: null,
  ...over,
});

const first = (take: number) => ({ after: Option.none(), take });

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `StaffIndex: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect(
          "keeps an entry once, with its reason, and finds it by staff member or by target",
          () =>
            Effect.gen(function* () {
              const index = yield* StaffIndex;
              const staffId = `staff-${unique()}`;
              const code = `code${unique()}`;
              const row = rowOf(staffId, `${staffId}:1`, "2026-11-20T10:00:00.123Z", {
                targets: [{ type: "link", id: code }],
                requestId: "req-synthetic-1",
              });
              yield* index.insert([row]);
              yield* index.insert([{ ...row, reason: "Something else" }]);
              const byStaff = yield* index.page(
                { staffId: Option.some(staffId), targetId: Option.none() },
                first(10),
              );
              assert.strictEqual(byStaff.entries.length, 1);
              assert.strictEqual(byStaff.entries[0]?.reason, "Reported as phishing");
              assert.deepStrictEqual(byStaff.entries[0]?.targets, [{ type: "link", id: code }]);
              const byTarget = yield* index.page(
                { staffId: Option.none(), targetId: Option.some(code) },
                first(10),
              );
              assert.deepStrictEqual(
                byTarget.entries.map((entry) => entry.id),
                [`${staffId}:1`],
              );
            }),
        );

        it.effect("pages newest first, and a day removed takes its rows", () =>
          Effect.gen(function* () {
            const index = yield* StaffIndex;
            const staffId = `staff-${unique()}`;
            const mine = { staffId: Option.some(staffId), targetId: Option.none() };
            yield* index.insert([
              rowOf(staffId, `${staffId}:1`, "2026-11-19T10:00:00Z", { day: `d-${staffId}-1` }),
              rowOf(staffId, `${staffId}:2`, "2026-11-20T10:00:00Z", { day: `d-${staffId}-2` }),
              rowOf(staffId, `${staffId}:3`, "2026-11-21T10:00:00Z", { day: `d-${staffId}-2` }),
            ]);
            const one = yield* index.page(mine, first(2));
            assert.deepStrictEqual(
              one.entries.map((entry) => entry.id),
              [`${staffId}:3`, `${staffId}:2`],
            );
            assert.isNotNull(one.cursor);
            yield* index.removeDay(`d-${staffId}-2`);
            const left = yield* index.page(mine, first(10));
            assert.deepStrictEqual(
              left.entries.map((entry) => entry.id),
              [`${staffId}:1`],
            );
          }),
        );
      });
    },
  );
}
