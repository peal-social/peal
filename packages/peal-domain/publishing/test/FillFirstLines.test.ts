import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PostId } from "peal-domain-shared/Post.id";
import { fillFirstLines, firstLinesBatch, firstLinesPerRun } from "../src/Post/FillFirstLines.ts";
import { memoryPostIndex, PostIndex, type PostRow } from "../src/Post/PostIndex.ts";
import { fold, type PostState } from "../src/Post/PostState.ts";
import { created, text, ws } from "./fixtures.ts";

// The job that fills the first lines of the rows the posts index kept
// before it kept them, over the index in memory, each post read as the
// aggregate holds it. Synthetic ids and text only.

const idOf = (n: number) => PostId.make(`post-before-${String(n).padStart(4, "0")}`);

const rowOf = (n: number): PostRow => ({
  postId: idOf(n),
  workspaceId: ws,
  status: "draft",
  result: null,
  scheduledAt: null,
  createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00Z"),
  socialAccountIds: [],
  tagIds: [],
  queueId: null,
  firstLine: null,
});

const saying = (body: string): PostState =>
  fold.PostCreated({ _tag: "Absent" }, created(text(body)));

const linesOf = Effect.gen(function* () {
  const index = yield* PostIndex;
  const page = yield* index.page(ws, { sort: "createdAsc" }, { after: Option.none(), take: 5000 });

  return new Map(page.entries.map((row) => [row.postId, row.firstLine]));
});

describe("the first lines of rows kept before", () => {
  it.effect(
    "are filled from each post, every row of every round, and a second run reads nothing",
    () => {
      const count = firstLinesBatch * 2 + 3;
      const reads: Array<PostId> = [];
      const read = (postId: PostId) =>
        Effect.sync(() => {
          reads.push(postId);
          return saying(`\n  Opening of ${postId}\nthe rest`);
        });
      return Effect.gen(function* () {
        const first = yield* fillFirstLines(read);
        assert.deepStrictEqual(first, { filled: count, passed: 0, failed: 0 });
        const lines = yield* linesOf;
        assert.strictEqual(lines.get(idOf(0)), `Opening of ${idOf(0)}`);
        assert.strictEqual(lines.get(idOf(count - 1)), `Opening of ${idOf(count - 1)}`);
        assert.strictEqual(reads.length, count);
        // Nothing left: one read of the index, no post read.
        const second = yield* fillFirstLines(read);
        assert.deepStrictEqual(second, { filled: 0, passed: 0, failed: 0 });
        assert.strictEqual(reads.length, count);
      }).pipe(Effect.provide(memoryPostIndex(Array.from({ length: count }, (_, n) => rowOf(n)))));
    },
  );

  it.effect("never undo a live edit that lands while the job reads the post", () =>
    Effect.gen(function* () {
      const index = yield* PostIndex;
      // The job reads the post as it was; the edit is written before the job writes.
      const run = yield* fillFirstLines((postId) =>
        index
          .update(postId, { firstLine: "The live edit" })
          .pipe(Effect.as(saying("What the post said before"))),
      );
      assert.deepStrictEqual(run, { filled: 0, passed: 1, failed: 0 });
      assert.strictEqual((yield* linesOf).get(idOf(1)), "The live edit");
    }).pipe(Effect.provide(memoryPostIndex([rowOf(1)]))),
  );

  it.effect("never bring back a row deleted before the job, or while it reads the post", () =>
    Effect.gen(function* () {
      const index = yield* PostIndex;
      const reads: Array<PostId> = [];
      yield* index.remove(idOf(1));
      const run = yield* fillFirstLines((postId) =>
        Effect.sync(() => reads.push(postId)).pipe(
          Effect.andThen(index.remove(postId)),
          Effect.as(saying("A line to forget")),
        ),
      );
      // The row deleted before is never read; the one deleted during the read is not written.
      assert.deepStrictEqual(reads, [idOf(2)]);
      assert.deepStrictEqual(run, { filled: 0, passed: 1, failed: 0 });
      assert.strictEqual((yield* linesOf).size, 0);
      const remaining = yield* index.unknownFirstLines(Option.none(), 10);
      assert.deepStrictEqual(remaining, []);
    }).pipe(Effect.provide(memoryPostIndex([rowOf(1), rowOf(2)]))),
  );

  it.effect("write a post erased or deleted, which has no text to read, as having none", () =>
    Effect.gen(function* () {
      const index = yield* PostIndex;
      const run = yield* fillFirstLines((postId) =>
        Effect.succeed(postId === idOf(1) ? { _tag: "Absent" as const } : saying("Kept")),
      );
      assert.deepStrictEqual(run, { filled: 2, passed: 0, failed: 0 });
      const lines = yield* linesOf;
      assert.deepStrictEqual(
        lines,
        new Map([
          [idOf(1), null],
          [idOf(2), "Kept"],
        ]),
      );
      // Known with none: a later run never reads it again.
      const remaining = yield* index.unknownFirstLines(Option.none(), 10);
      assert.deepStrictEqual(remaining, []);
    }).pipe(Effect.provide(memoryPostIndex([rowOf(1), rowOf(2)]))),
  );

  it.effect(
    "go on past posts that fail to be read, more than a run writes, to the rows after them",
    () => {
      const failing = firstLinesPerRun + 1;
      return Effect.gen(function* () {
        const index = yield* PostIndex;
        const run = yield* fillFirstLines((postId) =>
          postId === idOf(failing)
            ? Effect.succeed(saying("After the failures"))
            : Effect.die("unreadable"),
        );
        assert.deepStrictEqual(run, { filled: 1, passed: 0, failed: failing });
        assert.strictEqual((yield* linesOf).get(idOf(failing)), "After the failures");
        // The failed rows wait for the next run.
        assert.strictEqual((yield* index.unknownFirstLines(Option.none(), 2000)).length, failing);
      }).pipe(
        Effect.provide(memoryPostIndex(Array.from({ length: failing + 1 }, (_, n) => rowOf(n)))),
      );
    },
  );
});
