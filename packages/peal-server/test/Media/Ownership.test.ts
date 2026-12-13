import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { FolderRecord, memoryFolderRecord } from "../../src/Media/FolderRecord.ts";
import { MarkerStore, memoryMarkerStore } from "../../src/Media/OwnerMarker.ts";
import { Ownership, OwnershipLive, ownershipWith } from "../../src/Media/Ownership.ts";

const cluster = { system: "7300000000000000001", timeline: 1 };

/** One database over a marker: its ownership, built on its own record. */
const database = (marker: ReturnType<typeof memoryMarkerStore>, onCluster = cluster) => {
  const record = memoryFolderRecord(onCluster);
  const layer = OwnershipLive.pipe(Layer.provideMerge(Layer.mergeAll(record.layer, marker.layer)));
  return {
    record,
    run: <A, E>(effect: Effect.Effect<A, E, Ownership | FolderRecord | MarkerStore>) =>
      Effect.provide(effect, layer),
  };
};

const check = Effect.flatMap(Ownership, (ownership) => ownership.check);
const hold = Effect.flatMap(Ownership, (ownership) => ownership.hold);
const self = Effect.flatMap(FolderRecord, (record) => record.self);

describe("the media folder's owner marker", () => {
  it.effect(
    "is written by the first database that deletes from an unmarked folder, which then owns it",
    () =>
      Effect.gen(function* () {
        const marker = memoryMarkerStore();
        const one = database(marker);
        const verdict = yield* one.run(check);
        assert.strictEqual(verdict._tag, "Owned");
        const me = yield* one.run(self);
        const current = yield* marker.peek;
        assert.deepStrictEqual(current, Option.some({ id: me.id, epoch: 1, ...cluster }));
        assert.isTrue(me.claimed);
        // Checked again, it stays where it is: a delete never moves the epoch.
        assert.strictEqual((yield* one.run(check))._tag, "Owned");
        assert.strictEqual((yield* one.run(self)).epoch, 1);
      }),
  );

  it.effect("refuses another database, which never replaces it", () =>
    Effect.gen(function* () {
      const marker = memoryMarkerStore();
      const one = database(marker);
      const other = database(marker);
      yield* one.run(check);
      const written = yield* marker.peek;
      const checkOther = yield* other.run(check);
      assert.deepStrictEqual(checkOther, { _tag: "Refused", reason: "foreign" });
      const holdOther = yield* other.run(hold);
      assert.deepStrictEqual(holdOther, { _tag: "Refused", reason: "foreign" });
      const after = yield* marker.peek;
      assert.deepStrictEqual(after, written);
    }),
  );

  it.effect(
    "refuses this database on another cluster or timeline: restored, failed over, upgraded",
    () =>
      Effect.gen(function* () {
        const marker = memoryMarkerStore();
        const one = database(marker);
        yield* one.run(check);
        yield* one.record.rewrite({ cluster: { ...cluster, timeline: 2 } });
        const afterTimeline = yield* one.run(check);
        assert.deepStrictEqual(afterTimeline, { _tag: "Refused", reason: "restored" });
        yield* one.record.rewrite({ cluster: { system: "7300000000000000002", timeline: 1 } });
        const afterSystem = yield* one.run(check);
        assert.deepStrictEqual(afterSystem, { _tag: "Refused", reason: "restored" });
      }),
  );

  it.effect("refuses a database rewound behind the marker's epoch", () =>
    Effect.gen(function* () {
      const marker = memoryMarkerStore();
      const one = database(marker);
      yield* one.run(hold);
      yield* one.run(hold);
      const current = yield* marker.peek;
      assert.strictEqual(Option.getOrThrow(current).epoch, 2);
      // Restored to a backup taken before the second run, on the same timeline.
      yield* one.record.rewrite({ epoch: 1 });
      const rewound = yield* one.run(check);
      assert.deepStrictEqual(rewound, { _tag: "Refused", reason: "rewound" });
    }),
  );

  it.effect(
    "refuses a folder whose marker went once this database held it, and one it cannot read",
    () =>
      Effect.gen(function* () {
        const marker = memoryMarkerStore();
        const one = database(marker);
        yield* one.run(check);
        yield* marker.remove;
        const unmarked = yield* one.run(check);
        assert.deepStrictEqual(unmarked, { _tag: "Refused", reason: "unmarked" });
        const peeked = yield* marker.peek;
        assert.isTrue(Option.isNone(peeked));
        yield* marker.put("not a marker");
        const unreadable = yield* one.run(check);
        assert.deepStrictEqual(unreadable, { _tag: "Refused", reason: "foreign" });
      }),
  );

  it.effect(
    "is held by a sweep's run, its epoch moved on in the database then in the marker, until another moves it",
    () =>
      Effect.gen(function* () {
        const marker = memoryMarkerStore();
        const one = database(marker);
        const first = yield* one.run(hold);
        assert.strictEqual(first._tag, "Owned");
        if (first._tag !== "Owned") return;
        assert.strictEqual(first.marker.epoch, 1);
        const held = yield* one.run(
          Effect.flatMap(Ownership, (ownership) => ownership.stillHeld(first.marker)),
        );
        assert.isTrue(held);
        const second = yield* one.run(hold);
        assert.strictEqual(second._tag === "Owned" ? second.marker.epoch : 0, 2);
        assert.strictEqual((yield* one.run(self)).epoch, 2);
        const stillHeld = yield* one.run(
          Effect.flatMap(Ownership, (ownership) => ownership.stillHeld(first.marker)),
        );
        assert.isFalse(stillHeld);
      }),
  );

  it.effect("is contended when another writer replaced it between the read and the write", () =>
    Effect.gen(function* () {
      const marker = memoryMarkerStore();
      const one = database(marker);
      yield* one.run(check);
      const racing = Layer.succeed(
        MarkerStore,
        MarkerStore.of({
          read: Effect.flatMap(MarkerStore, (store) => store.read).pipe(
            Effect.provide(marker.layer),
          ),
          create: () => Effect.succeed(false),
          replace: () => Effect.succeed(false),
        }),
      );
      const verdict = yield* Effect.flatMap(Ownership, (ownership) => ownership.hold).pipe(
        Effect.provide(OwnershipLive.pipe(Layer.provide(Layer.mergeAll(one.record.layer, racing)))),
      );
      assert.deepStrictEqual(verdict, { _tag: "Refused", reason: "contended" });
    }),
  );

  it.effect("goes to the database whose create came first when two find the folder unmarked", () =>
    Effect.gen(function* () {
      const marker = memoryMarkerStore();
      const one = database(marker);
      const other = database(marker);
      // Both read no marker; the first writes it; the second's create-only write fails and reads it.
      yield* one.run(check);
      const otherVerdict = yield* other.run(check);
      assert.deepStrictEqual(otherVerdict, { _tag: "Refused", reason: "foreign" });
      assert.isFalse((yield* other.run(self)).claimed);
    }),
  );

  it.effect("is handed to a database by an operator's claim, whatever it said", () =>
    Effect.gen(function* () {
      const marker = memoryMarkerStore();
      const one = database(marker);
      const other = database(marker);
      yield* one.run(check);
      const claimed = yield* other.run(Effect.flatMap(Ownership, (ownership) => ownership.claim));
      const me = yield* other.run(self);
      assert.deepStrictEqual(claimed, { id: me.id, epoch: 1, ...cluster });
      assert.strictEqual((yield* other.run(check))._tag, "Owned");
      const oneVerdict = yield* one.run(check);
      assert.deepStrictEqual(oneVerdict, { _tag: "Refused", reason: "foreign" });
    }),
  );
});

describe("a stage's claim of the folder (PEAL_MEDIA_FOLDER_CLAIM)", () => {
  /** A database given the stage's claim word. */
  const claiming = (marker: ReturnType<typeof memoryMarkerStore>, word: string) => {
    const record = memoryFolderRecord(cluster);
    const layer = ownershipWith(Option.some(word)).pipe(
      Layer.provideMerge(Layer.mergeAll(record.layer, marker.layer)),
    );
    return {
      record,
      run: <A, E>(effect: Effect.Effect<A, E, Ownership | FolderRecord | MarkerStore>) =>
        Effect.provide(effect, layer),
    };
  };

  it.effect("hands a recreated database the folder an older one marked, once per word", () =>
    Effect.gen(function* () {
      const marker = memoryMarkerStore();
      yield* database(marker).run(check);
      // The stage's database is dropped and made again: a new id, the old marker.
      const recreated = claiming(marker, "2026-12-01");
      assert.strictEqual((yield* recreated.run(check))._tag, "Owned");
      const me = yield* recreated.run(self);
      const peeked = yield* marker.peek;
      assert.deepStrictEqual(
        peeked,
        Option.some({ id: me.id, epoch: 1, ...cluster, claim: "2026-12-01" }),
      );
      assert.strictEqual((yield* recreated.run(hold))._tag, "Owned");
      // Another database given the same word finds it used already: refused.
      const reused = yield* claiming(marker, "2026-12-01").run(check);
      assert.deepStrictEqual(reused, {
        _tag: "Refused",
        reason: "foreign",
      });
    }),
  );

  it.effect("claims nothing without a word, and a sweep's hold claims by the word too", () =>
    Effect.gen(function* () {
      const marker = memoryMarkerStore();
      yield* database(marker).run(check);
      const unclaimed = yield* database(marker).run(hold);
      assert.deepStrictEqual(unclaimed, {
        _tag: "Refused",
        reason: "foreign",
      });
      assert.strictEqual((yield* claiming(marker, "next").run(hold))._tag, "Owned");
    }),
  );
});
