import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import {
  AgentRandomBytes,
  newConversationId,
  newMessageId,
  newSkillId,
  uuidV7Of,
} from "#agent/ids.ts";
import { todayInEffect } from "#analytics/report.ts";
import { NewImportKey } from "#posts/import-key.ts";

describe("Effect Clock / DateTime / deterministic IDs", () => {
  it.effect("generates deterministic, time-ordered UUIDv7s driven by TestClock", () =>
    Effect.gen(function* () {
      const fixedRandom = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      const baseMillis = DateTime.makeUnsafe("2026-12-07T12:00:00Z").pipe(DateTime.toEpochMillis);

      yield* TestClock.setTime(baseMillis);

      const msg1 = yield* newMessageId();
      const conv1 = yield* newConversationId();

      assert.strictEqual(msg1, uuidV7Of(baseMillis, fixedRandom));
      assert.strictEqual(conv1, msg1);

      yield* TestClock.adjust("5 seconds");

      const skill2 = yield* newSkillId();

      assert.strictEqual(skill2, uuidV7Of(baseMillis + 5000, fixedRandom));
      assert.isTrue(skill2 > msg1);
    }).pipe(
      Effect.provide(
        Layer.succeed(
          AgentRandomBytes,
          Effect.succeed(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])),
        ),
      ),
    ),
  );

  it.effect("resolves todayInEffect from TestClock in named zones and UTC fallback", () =>
    Effect.gen(function* () {
      // 2026-12-07T23:30:00Z is already Dec 8 in Tokyo, still Dec 7 in New York and UTC.
      yield* DateTime.makeUnsafe("2026-12-07T23:30:00Z").pipe(
        DateTime.toEpochMillis,
        TestClock.setTime,
      );

      assert.deepStrictEqual(yield* todayInEffect("Asia/Tokyo"), {
        day: 8,
        month: 12,
        year: 2026,
      });
      assert.deepStrictEqual(yield* todayInEffect("America/New_York"), {
        day: 7,
        month: 12,
        year: 2026,
      });
      assert.deepStrictEqual(yield* todayInEffect("Not/A_Zone"), {
        day: 7,
        month: 12,
        year: 2026,
      });
    }),
  );

  it.effect("pins CSV import keys via NewImportKey reference", () =>
    Effect.gen(function* () {
      const draw = yield* NewImportKey;
      const key = yield* draw;

      assert.strictEqual(key, "00000000-0000-4000-8000-000000000042");
    }).pipe(
      Effect.provide(
        Layer.succeed(NewImportKey, Effect.succeed("00000000-0000-4000-8000-000000000042")),
      ),
    ),
  );
});
