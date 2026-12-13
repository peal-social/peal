import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  AssetIndex,
  type AssetRow,
  MemoryAssetIndex,
  parseCursor,
} from "peal-domain-media/Asset/AssetIndex";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleAssetIndex } from "../../src/Media/DrizzleAssetIndex.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite, run against every implementation of the port.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<AssetIndex>, boolean]> = [
  ["memory", MemoryAssetIndex, true],
  ["drizzle", DrizzleAssetIndex(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const rowOf = (workspaceId: WorkspaceId, at: string, over: Partial<AssetRow> = {}): AssetRow => ({
  assetId: MediaAssetId.make(`asset-${unique()}`),
  workspaceId,
  contentType: "image/png",
  byteSize: 1_000,
  status: "pending",
  aiGenerated: false,
  createdAt: DateTime.makeUnsafe(at),
  ...over,
});
const first = (take: number) => ({ after: Option.none(), take });

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `AssetIndex: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect(
          "keeps a file once, moves its status and whether AI made it, and forgets it",
          () =>
            Effect.gen(function* () {
              const index = yield* AssetIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const row = rowOf(ws, "2026-11-20T10:00:00.123Z");
              yield* index.insert(row);
              yield* index.insert({ ...row, byteSize: 9 });
              yield* index.setStatus(row.assetId, "ready");
              yield* index.setStatus(MediaAssetId.make(`asset-${unique()}`), "ready");
              const page = yield* index.page(ws, Option.none(), first(10));
              assert.deepStrictEqual(page.entries, [{ ...row, status: "ready" }]);
              yield* index.setAiGenerated(row.assetId, true);
              yield* index.setAiGenerated(MediaAssetId.make(`asset-${unique()}`), true);
              assert.deepStrictEqual((yield* index.page(ws, Option.none(), first(10))).entries, [
                { ...row, status: "ready", aiGenerated: true },
              ]);
              yield* index.remove(row.assetId);
              assert.deepStrictEqual((yield* index.page(ws, Option.none(), first(10))).entries, []);
            }),
        );

        it.effect("tells where each file it has stands, and nothing of one it has not", () =>
          Effect.gen(function* () {
            const index = yield* AssetIndex;
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const ready = rowOf(ws, "2026-11-20T10:00:00Z", { status: "ready" });
            const rejected = rowOf(ws, "2026-11-20T11:00:00Z", { status: "rejected" });
            yield* index.insert(ready);
            yield* index.insert(rejected);
            const unknown = MediaAssetId.make(`asset-${unique()}`);
            const found = yield* index.statuses([ready.assetId, rejected.assetId, unknown]);
            assert.strictEqual(found.size, 2);
            assert.strictEqual(found.get(ready.assetId), "ready");
            assert.strictEqual(found.get(rejected.assetId), "rejected");
            assert.isFalse(found.has(unknown));
            assert.strictEqual((yield* index.statuses([])).size, 0);
          }),
        );

        it.effect("counts the bytes of the workspaces named, a rejected file not", () =>
          Effect.gen(function* () {
            const index = yield* AssetIndex;
            const [a, b] = [WorkspaceId.make(`ws-${unique()}`), WorkspaceId.make(`ws-${unique()}`)];
            yield* index.insert(rowOf(a, "2026-11-20T10:00:00Z", { byteSize: 5_000_000_000 }));
            yield* index.insert(
              rowOf(b, "2026-11-20T10:00:00Z", { byteSize: 300, status: "ready" }),
            );
            yield* index.insert(
              rowOf(b, "2026-11-20T10:00:00Z", { byteSize: 7, status: "rejected" }),
            );
            const bothBytes = yield* index.bytes([a, b]);
            assert.strictEqual(bothBytes, 5_000_000_300);
            const bBytes = yield* index.bytes([b]);
            assert.strictEqual(bBytes, 300);
            const emptyBytes = yield* index.bytes([]);
            assert.strictEqual(emptyBytes, 0);
          }),
        );

        it.effect(
          "lists a workspace's files only, newest first, by status, and pages by cursor",
          () =>
            Effect.gen(function* () {
              const index = yield* AssetIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const old = rowOf(ws, "2026-11-18T10:00:00Z", { status: "ready" });
              const mid = rowOf(ws, "2026-11-19T10:00:00Z");
              const recent = rowOf(ws, "2026-11-20T10:00:00Z", { status: "ready" });
              for (const row of [
                old,
                mid,
                recent,
                rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-21T10:00:00Z"),
              ]) {
                yield* index.insert(row);
              }
              const one = yield* index.page(ws, Option.none(), first(2));
              assert.deepStrictEqual(
                one.entries.map((row) => row.assetId),
                [recent.assetId, mid.assetId],
              );
              const two = yield* index.page(ws, Option.none(), {
                after: parseCursor(one.cursor),
                take: 2,
              });
              assert.deepStrictEqual(
                two.entries.map((row) => row.assetId),
                [old.assetId],
              );
              assert.isNull(two.cursor);
              const ready = yield* index.page(ws, Option.some("ready"), first(10));
              assert.deepStrictEqual(
                ready.entries.map((row) => row.assetId),
                [recent.assetId, old.assetId],
              );
            }),
        );

        it.effect(
          "finds files by their name, letter case aside, and by their kind, never answering the name",
          () =>
            Effect.gen(function* () {
              const index = yield* AssetIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const cat = rowOf(ws, "2026-11-18T10:00:00Z");
              const brochure = rowOf(ws, "2026-11-19T10:00:00Z", {
                contentType: "application/pdf",
              });
              const unnamed = rowOf(ws, "2026-11-20T10:00:00Z");
              yield* index.insert({ ...cat, fileName: "Cat on a Mat.png" });
              yield* index.insert({ ...brochure, fileName: "Brochure.pdf" });
              yield* index.insert({ ...unnamed, fileName: null });
              const named = yield* index.page(ws, Option.none(), first(10), { name: "cAT" });
              assert.deepStrictEqual(named.entries, [cat]);
              const documents = yield* index.page(ws, Option.none(), first(10), {
                kind: "document",
              });
              assert.deepStrictEqual(
                documents.entries.map((row) => row.assetId),
                [brochure.assetId],
              );
              const images = yield* index.page(ws, Option.none(), first(10), {
                kind: "image",
                name: "mat",
              });
              assert.deepStrictEqual(
                images.entries.map((row) => row.assetId),
                [cat.assetId],
              );
              // Characters a pattern would read as wildcards match only themselves.
              assert.deepStrictEqual(
                (yield* index.page(ws, Option.none(), first(10), { name: "%" })).entries,
                [],
              );
            }),
        );
      });
    },
  );
}
