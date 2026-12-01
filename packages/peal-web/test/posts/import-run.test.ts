// An import's progress is read over HTTP until every row has its outcome:
// followed over the browser's WebSocket, which carries no workspace, the
// server refused it, and the page said the member's role no longer allowed
// importing (the end-to-end run found it).
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Option } from "effect";
import type { Progress } from "peal-domain-publishing/Import/ImportState";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { progressWhenDone } from "#posts/import-run.ts";

const accepted = (done: boolean): Progress => ({
  _tag: "Accepted",
  acceptedAt: DateTime.makeUnsafe("2026-12-01T09:00:00Z"),
  done,
  importKey: "key-1",
  importedBy: UserId.make("user-1"),
  outcomes: [],
  rows: 1,
  workspaceId: WorkspaceId.make("ws-1"),
});

// A read that answers each of `answers` in turn, then the last again.
const readsOf = (answers: readonly (Progress | null)[]) => {
  let index = 0;

  return {
    read: Effect.sync(() => {
      const answer = answers[Math.min(index, answers.length - 1)] ?? null;

      index += 1;

      return answer;
    }),
    reads: () => index,
  };
};

describe("an import's progress, read until it is done", () => {
  it.live("is read again until every row has its outcome", () =>
    Effect.gen(function* readUntilDone() {
      const { read, reads } = readsOf([
        { _tag: "Absent" },
        accepted(false),
        accepted(true),
      ]);

      const done = yield* progressWhenDone(read, "1 millis", "5 seconds");

      assert.isTrue(Option.isSome(done));
      assert.strictEqual(reads(), 3);
    })
  );

  it.live("is none when it is not done in time", () =>
    Effect.gen(function* readNeverDone() {
      const { read } = readsOf([accepted(false)]);

      const done = yield* progressWhenDone(read, "5 millis", "40 millis");

      assert.isTrue(Option.isNone(done));
    })
  );

  it.live("fails with a read's own failure, which is not read again", () =>
    Effect.gen(function* readRefused() {
      let reads = 0;

      const refused = Effect.suspend(() => {
        reads += 1;

        return Effect.fail({ _tag: "MissingPermission" as const });
      });

      const failure = yield* Effect.flip(
        progressWhenDone(refused, "1 millis", "5 seconds")
      );

      assert.deepStrictEqual(failure, { _tag: "MissingPermission" });
      assert.strictEqual(reads, 1);
    })
  );
});
