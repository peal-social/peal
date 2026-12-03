import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  FolderRecord,
  memoryFolderRecord,
  postgresFolderRecord,
} from "../../src/Media/FolderRecord.ts";
import { databaseMissing, databaseUrl, Migrated, url } from "./support.ts";

// The record of this database's claim on the media folder, on each
// implementation. One row per database: the Postgres half reads and moves
// the run's own database's row, which no other suite writes.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<FolderRecord>, boolean]> = [
  ["memory", Layer.suspend(() => memoryFolderRecord().layer), true],
  ["postgres", postgresFolderRecord(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

for (const [name, record, available] of implementations) {
  describe.skipIf(!available)(
    `FolderRecord: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(record)((it) => {
        it.effect("makes this database's id once, and moves its epoch on", () =>
          Effect.gen(function* () {
            const folder = yield* FolderRecord;
            const self = yield* folder.self;
            assert.deepStrictEqual(yield* folder.peek, Option.some(self));
            assert.deepStrictEqual((yield* folder.self).id, self.id);
            const next = yield* folder.advance;
            assert.strictEqual(next, self.epoch + 1);
            assert.strictEqual((yield* folder.self).epoch, next);
            yield* folder.markClaimed;
            assert.isTrue((yield* folder.self).claimed);
          }),
        );

        it.effect("names the cluster it runs on and its timeline", () =>
          Effect.gen(function* () {
            const cluster = yield* (yield* FolderRecord).cluster;
            assert.isTrue(cluster.system.length > 0);
            assert.isTrue(Number.isInteger(cluster.timeline) && cluster.timeline >= 1);
          }),
        );

        it.effect("keeps where the orphan sweep stopped", () =>
          Effect.gen(function* () {
            const folder = yield* FolderRecord;
            yield* folder.self;
            yield* folder.saveOrphanCursor(Option.some("media/ws-1/asset-1.png"));
            assert.deepStrictEqual(
              yield* folder.orphanCursor,
              Option.some("media/ws-1/asset-1.png"),
            );
            yield* folder.saveOrphanCursor(Option.none());
            assert.deepStrictEqual(yield* folder.orphanCursor, Option.none());
          }),
        );
      });
    },
  );
}
