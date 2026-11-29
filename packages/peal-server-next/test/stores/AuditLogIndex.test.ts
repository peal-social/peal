import { assert, describe, layer } from "@effect/vitest";
import { AuditLogIndex, type AuditLogRow, MemoryAuditLogIndex, parseCursor } from "peal-domain-audit-logs/AuditLogIndex";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { DrizzleAuditLogIndex } from "../../src/AuditLogs/DrizzleAuditLogIndex.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite, run against every implementation of the port, so the memory
// index the stories use and the Postgres one cannot drift apart.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<AuditLogIndex>, boolean]> = [
  ["memory", MemoryAuditLogIndex, true],
  ["drizzle", DrizzleAuditLogIndex(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const everything = { actorId: Option.none(), operation: Option.none() };
const first = (take: number) => ({ after: Option.none(), take });

const logOf = (workspaceId: WorkspaceId, id: string, at: string, over: Partial<AuditLogRow> = {}): AuditLogRow => ({
  id,
  workspaceId,
  day: `${workspaceId}.${at.slice(0, 10)}`,
  occurredAt: DateTime.makeUnsafe(at),
  operation: "shortlinks.ChooseShortLinkDefault",
  outcome: "succeeded",
  surface: "api",
  actor: { _tag: "user", userId: UserId.make("user-1") },
  objectIds: {},
  requestId: null,
  ...over,
});

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(`AuditLogIndex: ${name}${available ? "" : ` (${databaseMissing})`}`, () => {
    layer(store)((it) => {
      it.effect("keeps an audit log once, with every field as written", () =>
        Effect.gen(function* () {
          const index = yield* AuditLogIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const log = logOf(ws, `${ws}:1`, "2026-11-20T10:00:00.123Z", {
            outcome: "MissingPermission",
            surface: "mcp",
            actor: { _tag: "apiKey", apiKeyId: "key-synthetic-1" },
            objectIds: { postId: "0195f1a2-0000-7000-8000-000000000001" },
            requestId: "req-synthetic-1",
          });
          yield* index.insert([log]);
          yield* index.insert([{ ...log, operation: "shortlinks.Other" }]);
          const page = yield* index.page(ws, everything, first(10));
          assert.strictEqual(page.entries.length, 1);
          const [row] = page.entries;
          assert.deepStrictEqual({ ...row, occurredAt: DateTime.formatIso(row!.occurredAt) }, {
            ...log,
            occurredAt: "2026-11-20T10:00:00.123Z",
          });
        }),
      );

      it.effect("lists a workspace's audit logs only, newest first, by operation and by actor", () =>
        Effect.gen(function* () {
          const index = yield* AuditLogIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const other = WorkspaceId.make(`ws-${unique()}`);
          yield* index.insert([
            logOf(ws, `${ws}:1`, "2026-11-20T09:00:00Z"),
            logOf(ws, `${ws}:2`, "2026-11-20T10:00:00Z", { operation: "shortlinks.Other", actor: { _tag: "apiKey", apiKeyId: "key-1" } }),
            logOf(other, `${other}:1`, "2026-11-20T11:00:00Z"),
          ]);
          const all = yield* index.page(ws, everything, first(10));
          assert.deepStrictEqual(all.entries.map((row) => row.id), [`${ws}:2`, `${ws}:1`]);
          const byOperation = yield* index.page(ws, { ...everything, operation: Option.some("shortlinks.Other") }, first(10));
          assert.deepStrictEqual(byOperation.entries.map((row) => row.id), [`${ws}:2`]);
          const byUser = yield* index.page(ws, { ...everything, actorId: Option.some("user-1") }, first(10));
          assert.deepStrictEqual(byUser.entries.map((row) => row.id), [`${ws}:1`]);
          const byKey = yield* index.page(ws, { ...everything, actorId: Option.some("key-1") }, first(10));
          assert.deepStrictEqual(byKey.entries.map((row) => row.id), [`${ws}:2`]);
        }),
      );

      it.effect("pages by cursor, audit logs of one instant ordered by id, the last page without one", () =>
        Effect.gen(function* () {
          const index = yield* AuditLogIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          yield* index.insert(["a", "b", "c"].map((id) => logOf(ws, `${ws}:${id}`, "2026-11-20T10:00:00.500Z")));
          const one = yield* index.page(ws, everything, first(2));
          assert.deepStrictEqual(one.entries.map((row) => row.id), [`${ws}:c`, `${ws}:b`]);
          assert.isString(one.cursor);
          const two = yield* index.page(ws, everything, { after: parseCursor(one.cursor), take: 2 });
          assert.deepStrictEqual(two.entries.map((row) => row.id), [`${ws}:a`]);
          assert.isNull(two.cursor);
        }),
      );

      it.effect("removes one day's book and nothing else", () =>
        Effect.gen(function* () {
          const index = yield* AuditLogIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          yield* index.insert([logOf(ws, `${ws}:1`, "2026-11-20T10:00:00Z"), logOf(ws, `${ws}:2`, "2026-11-21T10:00:00Z")]);
          yield* index.removeDay(`${ws}.2026-11-20`);
          const page = yield* index.page(ws, everything, first(10));
          assert.deepStrictEqual(page.entries.map((row) => row.id), [`${ws}:2`]);
        }),
      );
    });
  });
}
