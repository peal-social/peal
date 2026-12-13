import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import {
  AssetIndex,
  type Listed as Status,
  memoryAssetIndex,
} from "peal-domain-media/Asset/AssetIndex";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cronRuns } from "../../src/Jobs.ts";
import { memoryFolderRecord } from "../../src/Media/FolderRecord.ts";
import {
  type Listed,
  FolderListing,
  OrphanSweep,
  assetOfKey,
  orphanSweep,
  type SweepSettings,
} from "../../src/Media/OrphanSweep.ts";
import { runOrphanSweep } from "../../src/Media/OrphanSweepCron.ts";
import { type Marker, memoryMarkerStore } from "../../src/Media/OwnerMarker.ts";
import { OwnershipLive } from "../../src/Media/Ownership.ts";

const settings: SweepSettings = {
  enabled: true,
  orphansAfter: Duration.days(1),
  batch: 500,
  orphansLimit: 100,
};

/** A media folder in memory, its files dated as given. */
const folderOf = (files: ReadonlyArray<Listed>) => {
  const objects = new Map(files.map((file) => [file.key, file]));
  const layer = Layer.succeed(
    FolderListing,
    FolderListing.of({
      page: (after, size) =>
        Effect.sync(() => {
          const sorted = [...objects.values()]
            .toSorted((a, b) => (a.key < b.key ? -1 : 1))
            .filter((file) =>
              Option.match(after, { onNone: () => true, onSome: (key) => file.key > key }),
            );
          const page = sorted.slice(0, size);
          return {
            objects: page,
            next: sorted.length > size ? Option.fromUndefinedOr(page.at(-1)?.key) : Option.none(),
          };
        }),
      remove: (key) => Effect.sync(() => void objects.delete(key)),
    }),
  );
  return { layer, keys: () => [...objects.keys()].toSorted() };
};

const daysAgo = (days: number) => DateTime.makeUnsafe(Date.now() - days * 86_400_000);
const file = (key: string, days = 2): Listed => ({ key, byteSize: 10, modifiedAt: daysAgo(days) });
const ws = WorkspaceId.make("ws-sweep");

/** A world of one database: the folder, the index with `rows`, the marker, and the sweep. */
const world = (
  files: ReadonlyArray<Listed>,
  rows: ReadonlyArray<readonly [string, Status]>,
  options: { readonly settings?: SweepSettings; readonly marker?: Marker } = {},
) => {
  const folder = folderOf(files);
  const marker = memoryMarkerStore();
  const record = memoryFolderRecord({ system: "7300000000000000001", timeline: 1 });
  const index = memoryAssetIndex();
  const sweep = orphanSweep(options.settings ?? settings).pipe(
    Layer.provide(OwnershipLive),
    Layer.provideMerge(Layer.mergeAll(folder.layer, index, record.layer, marker.layer)),
  );
  const seeded = Effect.gen(function* () {
    const assets = yield* AssetIndex;
    for (const [assetId, status] of rows) {
      yield* assets.insert({
        assetId: MediaAssetId.make(assetId),
        workspaceId: ws,
        contentType: "image/png",
        byteSize: 10,
        aiGenerated: false,
        status,
        createdAt: daysAgo(3),
      });
    }
    if (options.marker !== undefined) yield* marker.put(options.marker);
  });
  return {
    folder,
    run: Effect.gen(function* () {
      yield* seeded;
      return yield* (yield* OrphanSweep).run;
    }).pipe(Effect.provide(sweep)),
  };
};

describe("a key of the media folder", () => {
  it("names an asset only when the model writes it so", () => {
    assert.deepStrictEqual(
      assetOfKey("media/ws-1/asset-1.png"),
      Option.some(MediaAssetId.make("asset-1")),
    );
    assert.isTrue(Option.isNone(assetOfKey("media/.owner")));
    assert.isTrue(Option.isNone(assetOfKey("media/ws-1/asset-1.svg")));
    assert.isTrue(Option.isNone(assetOfKey("media/ws-1/nested/asset-1.png")));
    assert.isTrue(Option.isNone(assetOfKey("media/ws-1/asset.1.png")));
  });
});

// Live clock: the bucket dates its files with the real one.
describe("the orphan sweep", () => {
  it.live("deletes old files no asset holds, or a rejected one holds, and keeps every other", () =>
    Effect.gen(function* () {
      const { folder, run } = world(
        [
          file("media/ws-sweep/gone.png"),
          file("media/ws-sweep/rejected.png"),
          file("media/ws-sweep/ready.png"),
          file("media/ws-sweep/pending.png"),
          file("media/ws-sweep/young.png", 0.1),
          file("media/.owner"),
          file("media/ws-sweep/notes.txt"),
        ],
        [
          ["rejected", "rejected"],
          ["ready", "ready"],
          ["pending", "pending"],
        ],
      );
      const report = yield* run;
      assert.deepStrictEqual(report, { swept: 2, bytes: 20, stopped: Option.none() });
      assert.deepStrictEqual(folder.keys(), [
        "media/.owner",
        "media/ws-sweep/notes.txt",
        "media/ws-sweep/pending.png",
        "media/ws-sweep/ready.png",
        "media/ws-sweep/young.png",
      ]);
    }),
  );

  it.live("deletes nothing in a folder another database owns", () =>
    Effect.gen(function* () {
      const { folder, run } = world([file("media/ws-sweep/gone.png")], [], {
        marker: { id: "another-database", epoch: 4, system: "7300000000000000009", timeline: 1 },
      });
      const report = yield* run;
      assert.deepStrictEqual(report.stopped, Option.some("foreign"));
      assert.deepStrictEqual(folder.keys(), ["media/ws-sweep/gone.png"]);
    }),
  );

  it.live("stops, deleting none, on a page with more orphans than a sound database leaves", () =>
    Effect.gen(function* () {
      const many = Array.from({ length: 4 }, (_, n) => file(`media/ws-sweep/orphan-${n}.png`));
      const { folder, run } = world(many, [], { settings: { ...settings, orphansLimit: 3 } });
      assert.deepStrictEqual((yield* run).stopped, Option.some("breaker"));
      assert.strictEqual(folder.keys().length, 4);
    }),
  );

  it.live("stops on a page where more than a fifth of fifty old files are orphans", () =>
    Effect.gen(function* () {
      const held = Array.from({ length: 39 }, (_, n) => `held-${n}`);
      const orphans = Array.from({ length: 11 }, (_, n) => file(`media/ws-sweep/orphan-${n}.png`));
      const { folder, run } = world(
        [...held.map((id) => file(`media/ws-sweep/${id}.png`)), ...orphans],
        held.map((id) => [id, "ready"] as const),
      );
      assert.deepStrictEqual((yield* run).stopped, Option.some("breaker"));
      assert.strictEqual(folder.keys().length, 50);
    }),
  );

  it.live("deletes at most a batch a run", () =>
    Effect.gen(function* () {
      const { folder, run } = world(
        Array.from({ length: 5 }, (_, n) => file(`media/ws-sweep/orphan-${n}.png`)),
        [],
        { settings: { ...settings, batch: 2 } },
      );
      assert.strictEqual((yield* run).swept, 2);
      assert.strictEqual(folder.keys().length, 3);
    }),
  );

  it.live("does nothing while switched off", () =>
    Effect.gen(function* () {
      const { folder, run } = world([file("media/ws-sweep/gone.png")], [], {
        settings: { ...settings, enabled: false },
      });
      const result = yield* run;
      assert.deepStrictEqual(result, { swept: 0, bytes: 0, stopped: Option.none() });
      assert.deepStrictEqual(folder.keys(), ["media/ws-sweep/gone.png"]);
    }),
  );

  it.live(
    "cron runner builds its scoped layer per run so the layer's scope stays open during sweep.run",
    () =>
      Effect.gen(function* () {
        let runs = 0;
        // Mirrors `sharedDrizzle`: captures the Layer's scope at build time and
        // runs every operation under that scope; a closed scope fails with
        // InterruptError.
        const scopedSweep = Layer.effect(
          OrphanSweep,
          Effect.gen(function* () {
            const scope = yield* Effect.scope;

            return OrphanSweep.of({
              run: Effect.sync(() => {
                runs += 1;
                return { swept: 0, bytes: 0, stopped: Option.none() };
              }).pipe(Scope.provide(scope)),
            });
          }),
        );
        const okMetric = Metric.withAttributes(cronRuns, {
          cron: "mediaOrphanSweep",
          outcome: "ok",
        });
        const failedMetric = Metric.withAttributes(cronRuns, {
          cron: "mediaOrphanSweep",
          outcome: "failed",
        });
        const beforeOk = (yield* Metric.value(okMetric)).count;
        const beforeFailed = (yield* Metric.value(failedMetric)).count;

        const job = runOrphanSweep(scopedSweep);
        yield* job;
        yield* job;

        assert.strictEqual(runs, 2);
        assert.strictEqual((yield* Metric.value(okMetric)).count - beforeOk, 2);
        assert.strictEqual((yield* Metric.value(failedMetric)).count - beforeFailed, 0);

        const failing = Layer.succeed(
          OrphanSweep,
          OrphanSweep.of({ run: Effect.die(new Error("synthetic sweep failure")) }),
        );
        yield* runOrphanSweep(failing);
        assert.strictEqual((yield* Metric.value(failedMetric)).count - beforeFailed, 1);
      }),
  );
});
