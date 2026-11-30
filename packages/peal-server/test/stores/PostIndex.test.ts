import { assert, describe, layer } from "@effect/vitest";
import { MemoryPostIndex, parseCursor, PostIndex, type PostRow } from "peal-domain-publishing/Post/PostIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ClaimLedger, MemoryClaimLedger } from "../../src/Publishing/ClaimLedger.ts";
import { DrizzleClaimLedger, DrizzlePostIndex } from "../../src/Publishing/DrizzleStores.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite per port, each run against every implementation.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<PostIndex | ClaimLedger>, boolean]> = [
  ["memory", Layer.mergeAll(MemoryPostIndex, MemoryClaimLedger), true],
  [
    "drizzle",
    Layer.mergeAll(DrizzlePostIndex(url), DrizzleClaimLedger(url)).pipe(Layer.provide(Migrated)),
    databaseUrl !== "",
  ],
];

const rowOf = (workspaceId: WorkspaceId, at: string, over: Partial<PostRow> = {}): PostRow => ({
  postId: PostId.make(`post-${unique()}`),
  workspaceId,
  status: "draft",
  result: null,
  scheduledAt: null,
  createdAt: DateTime.makeUnsafe(at),
  ...over,
});
const first = (take: number) => ({ after: Option.none(), take });

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(`PostIndex and ClaimLedger: ${name}${available ? "" : ` (${databaseMissing})`}`, () => {
    layer(store)((it) => {
      it.effect("keeps a post once, moves only the fields a change names, and forgets it", () =>
        Effect.gen(function* () {
          const index = yield* PostIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const row = rowOf(ws, "2026-11-20T10:00:00.250Z");
          yield* index.insert(row);
          yield* index.insert({ ...row, status: "cancelled" });
          const at = DateTime.makeUnsafe("2026-11-21T08:30:00Z");
          yield* index.update(row.postId, { status: "scheduled", scheduledAt: at });
          yield* index.update(row.postId, { status: "finished", result: "published" });
          yield* index.update(PostId.make(`post-${unique()}`), { status: "finished" });
          const page = yield* index.page(ws, Option.none(), first(10));
          assert.deepStrictEqual(page.entries, [{ ...row, status: "finished", result: "published", scheduledAt: at }]);
          yield* index.remove(row.postId);
          assert.deepStrictEqual((yield* index.page(ws, Option.none(), first(10))).entries, []);
        }),
      );

      it.effect("lists a workspace's posts only, newest first, by status, and pages by cursor", () =>
        Effect.gen(function* () {
          const index = yield* PostIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const old = rowOf(ws, "2026-11-18T10:00:00Z", { status: "scheduled" });
          const mid = rowOf(ws, "2026-11-19T10:00:00Z");
          const recent = rowOf(ws, "2026-11-20T10:00:00Z", { status: "scheduled" });
          for (const row of [old, mid, recent, rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-21T10:00:00Z")]) {
            yield* index.insert(row);
          }
          const one = yield* index.page(ws, Option.none(), first(2));
          assert.deepStrictEqual(one.entries.map((row) => row.postId), [recent.postId, mid.postId]);
          const two = yield* index.page(ws, Option.none(), { after: parseCursor(one.cursor), take: 2 });
          assert.deepStrictEqual(two.entries.map((row) => row.postId), [old.postId]);
          assert.isNull(two.cursor);
          const scheduled = yield* index.page(ws, Option.some("scheduled"), first(10));
          assert.deepStrictEqual(scheduled.entries.map((row) => row.postId), [recent.postId, old.postId]);
        }),
      );

      it.effect("a claim is unknown, then held in its round, then given back", () =>
        Effect.gen(function* () {
          const ledger = yield* ClaimLedger;
          const claimId = `post-${unique()}@2026-11`;
          assert.isTrue(Option.isNone(yield* ledger.get(claimId)));
          yield* ledger.put({ claimId, round: 1, held: true });
          assert.deepStrictEqual(yield* ledger.get(claimId), Option.some({ claimId, round: 1, held: true }));
          yield* ledger.put({ claimId, round: 1, held: false });
          assert.deepStrictEqual(yield* ledger.get(claimId), Option.some({ claimId, round: 1, held: false }));
        }),
      );
    });
  });
}
