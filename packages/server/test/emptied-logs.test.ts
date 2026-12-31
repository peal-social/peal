import * as Domain from "@alchemy.run/domain";
import * as DomainInMemory from "@alchemy.run/domain/InMemory";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { PostgresDomainPlatformLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { forgetViews, readUntil, transactionsInTwoSeconds } from "./support/domain-rows.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const about = { group: Schema.String, meter: Schema.String };

class Counted extends Domain.Event("Counted", { ...about, value: Schema.Int }) {}

class Noted extends Domain.Event("Noted", about) {}

class Count extends Domain.Command("Count", {
  events: [Counted],
  input: { ...about, value: Schema.Int },
}) {}

class Note extends Domain.Command("Note", { events: [Noted], input: about }) {}

class Meter extends Domain.Aggregate("Meter", {
  commands: [Count, Note],
  decide: {
    Count: (_, { group, meter, value }) => [new Counted({ group, meter, value })],
    Note: (_, { group, meter }) => [new Noted({ group, meter })],
  },
  evolve: {
    Counted: (total, { value }) => total + value,
    Noted: (total) => total,
  },
  id: Schema.String,
  initial: 0,
  keyOf: ({ meter }) => meter,
  state: Schema.Int,
}) {}

class PurgeMeter extends Domain.Rewrite("PurgeMeter", { delete: true, of: Meter }) {}

class DropCountsBelow extends Domain.Rewrite("DropCountsBelow", {
  events: { Counted: (event, { limit }) => (event.value < limit ? null : event) },
  input: { limit: Schema.Int },
  of: Meter,
}) {}

class DropNotes extends Domain.Rewrite("DropNotes", {
  events: { Noted: () => null },
  of: Meter,
}) {}

class CompactMeter extends Domain.Compaction("CompactMeter", { of: Meter, rollup: () => [] }) {}

/** Each key reads the log of every meter of its group. */
class GroupTotals extends Domain.View("GroupTotals", {
  events: [],
  evolve: {
    Counted: (totals, { meter, value }) => ({ ...totals, [meter]: (totals[meter] ?? 0) + value }),
  },
  from: [Meter],
  initial: {},
  key: Schema.String,
  keyOf: { Counted: ({ event }) => event.group },
  state: Schema.Record(Schema.String, Schema.Int),
}) {}

/** Each key reads the log of one meter, its own. */
class MeterTotal extends Domain.View("MeterTotal", {
  events: [],
  evolve: { Counted: (total, { value }) => total + value },
  from: [Meter],
  initial: 0,
  key: Meter,
  state: Schema.Int,
}) {}

class TellCounts extends Domain.Policy("TellCounts", { from: [Meter], on: [Counted] }) {}

const declared = {
  aggregates: [Meter],
  compactions: [CompactMeter],
  rewrites: [PurgeMeter, DropCountsBelow, DropNotes],
};

class MeteringBefore extends Domain.Model("Metering", declared) {}

class Metering extends Domain.Model("Metering", {
  ...declared,
  policies: [TellCounts],
  views: [GroupTotals, MeterTotal],
}) {}

const CompactMeterLive = CompactMeter.toLayer(Effect.succeed(() => Effect.void));

/** The model with its views and its policy, which adds what it is told to `told`. */
const meteringTelling = (told: string[]) =>
  Metering.layer(
    Layer.mergeAll(
      CompactMeterLive,
      TellCounts.toLayer(
        Effect.succeed(({ event }) =>
          Effect.sync(() => {
            told.push(`${event.meter}:${String(event.value)}`);
          }),
        ),
      ),
    ),
  );

const group = "all";
const meterIds = ["whole", "start", "middle", "end", "every", "purged", "compacted"] as const;

const count = (meter: string, value: number) =>
  Effect.flatMap(Meter, (meters) => meters.send(new Count({ group, meter, value })));

const note = (meter: string) =>
  Effect.flatMap(Meter, (meters) => meters.send(new Note({ group, meter })));

/** Records on every meter, then removes from its log what its name says. */
const recordThenRemove = Effect.gen(function* () {
  const meters = yield* Meter;
  for (const meter of meterIds) {
    yield* count(meter, 1);
    yield* count(meter, 5);
  }
  yield* meters.rewrite("start", new DropCountsBelow({ limit: 2 }));
  yield* count("middle", 1);
  yield* count("middle", 7);
  yield* meters.rewrite("middle", new DropCountsBelow({ limit: 2 }));
  yield* note("end");
  yield* note("end");
  yield* meters.rewrite("end", new DropNotes());
  yield* meters.rewrite("every", new DropCountsBelow({ limit: 9 }));
  yield* meters.rewrite("purged", new PurgeMeter());
  yield* meters.rewrite("compacted", new PurgeMeter());
  yield* note("compacted");
  yield* meters.compact("compacted", CompactMeter);
});

/** What both views show, meter by meter, and whether each has read all there was before it. */
const readViews = Effect.gen(function* () {
  const groupTotals = yield* GroupTotals;
  const meterTotal = yield* MeterTotal;
  const totals = yield* groupTotals.get(group);
  const byGroup = Option.getOrElse(totals, () => ({}));
  const byMeter: Record<string, number> = {};
  for (const meter of meterIds) {
    const total = yield* meterTotal.get(Meter.ref(meter));
    if (Option.isSome(total)) {
      byMeter[meter] = total.value;
    }
  }

  return {
    byGroup,
    byMeter,
    isComplete: (yield* groupTotals.history).complete && (yield* meterTotal.history).complete,
  };
});

const isShown =
  (expected: Readonly<Record<string, number>>) =>
  ({ byGroup, byMeter, isComplete }: Effect.Success<typeof readViews>) =>
    isComplete && [byGroup, byMeter].every((shown) => Equal.equals(shown, expected));

const expectShown = (expected: Readonly<Record<string, number>>) =>
  Effect.gen(function* () {
    const shown = yield* readUntil(readViews, isShown(expected));
    expect(shown).toEqual({ byGroup: expected, byMeter: expected, isComplete: true });
  });

/** The views show what is left in each log, then what is recorded next. */
const buildsTheViews = (told: string[]) =>
  Effect.gen(function* () {
    const left = { end: 6, middle: 12, start: 5, whole: 6 };
    yield* expectShown(left);
    // A policy acts on new events only.
    expect(told).toEqual([]);

    yield* count("whole", 10);
    yield* count("end", 10);
    yield* count("purged", 3);
    yield* expectShown({ ...left, end: 16, purged: 3, whole: 16 });
    yield* readUntil(
      Effect.sync(() => told.length),
      (length) => length === 3,
    );
    expect(told.toSorted()).toEqual(["end:10", "purged:3", "whole:10"]);
  });

describe("views added after events were removed", () => {
  it.live(
    "are built in memory from what is left",
    () =>
      Effect.gen(function* () {
        const services = yield* Layer.build(DomainInMemory.make().layer);
        const platform = Layer.succeedContext(services);
        const told: string[] = [];
        yield* recordThenRemove.pipe(
          Effect.provide(MeteringBefore.layer(CompactMeterLive).pipe(Layer.provide(platform))),
        );
        yield* buildsTheViews(told).pipe(
          Effect.provide(meteringTelling(told).pipe(Layer.provide(platform))),
        );
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live.skipIf(postgresUrl.length === 0)(
    "are built on PostgreSQL from what is left, and then nothing runs",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const platform = PostgresDomainPlatformLayer.pipe(
          Layer.provide(makePostgresWriterLayer(Redacted.make(databaseUrl), 1)),
        );
        yield* recordThenRemove.pipe(
          Effect.provide(meteringTelling([]).pipe(Layer.provide(platform))),
        );
        yield* forgetViews(databaseUrl, { model: "Metering" });
        const told: string[] = [];
        yield* Effect.gen(function* () {
          yield* buildsTheViews(told);
          const transactions = yield* transactionsInTwoSeconds(databaseUrl);
          expect(transactions).toBeLessThan(100);
        }).pipe(Effect.provide(meteringTelling(told).pipe(Layer.provide(platform))));
      }).pipe(Effect.scoped),
    60_000,
  );
});
