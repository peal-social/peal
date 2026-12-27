import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { SqlClient } from "effect/sql/SqlClient";
import {
  ensureOperationalTables,
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const postgresSql = () => makePostgresSqlLayer(Redacted.make(postgresUrl ?? ""), 4);

const backends: ReadonlyArray<readonly [string, () => Layer.Layer<OperationalStore>]> = [
  ["memory", () => OperationalStoreMemory],
  ...(postgresUrl === undefined || postgresUrl.length === 0
    ? []
    : [
        [
          "postgres",
          () => OperationalStorePostgres.pipe(Layer.provide(postgresSql()), Layer.orDie),
        ] as const,
      ]),
];

const uniqueWorkspace = () => `ws_marks_${crypto.randomUUID()}`;

const member = (workspaceId: string, role: "editor" | "owner") => ({
  email: "someone@peal.example",
  mfaEnabled: false,
  name: "Someone",
  role,
  userId: "usr_marks",
  workspaceId,
});

describe.each(backends)("domain sync marks (%s)", (_, layer) => {
  it.live("applies each version once and never an older one", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = uniqueWorkspace();
      const applyRole = (version: number, role: "editor" | "owner") =>
        store.applyAtVersion(
          { key: `Workspace/${workspaceId}/member/usr_marks`, version, workspaceId },
          store.upsertMembership(member(workspaceId, role)),
        );

      const first = yield* applyRole(3, "editor");
      const older = yield* applyRole(2, "owner");
      const same = yield* applyRole(3, "owner");
      expect([first, older, same]).toEqual([true, false, false]);
      expect((yield* store.getMembership(workspaceId, "usr_marks"))?.role).toBe("editor");
      const newer = yield* applyRole(4, "owner");
      expect(newer).toBe(true);
      expect((yield* store.getMembership(workspaceId, "usr_marks"))?.role).toBe("owner");
    }).pipe(Effect.provide(layer())),
  );

  it.live("lets a removal run again at its own version, and still not over a newer one", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = uniqueWorkspace();
      const remove = (version: number) =>
        store.applyAtVersion(
          {
            allowSameVersion: true,
            key: `Workspace/${workspaceId}/member/usr_marks`,
            version,
            workspaceId,
          },
          store.deleteMembership(workspaceId, "usr_marks"),
        );
      const putBack = store.upsertMembership(member(workspaceId, "editor"));

      const isMember = Effect.map(
        store.getMembership(workspaceId, "usr_marks"),
        (found) => found !== null,
      );

      yield* putBack;
      const first = yield* remove(4);
      yield* putBack;
      const older = yield* remove(3);
      const afterOlder = yield* isMember;
      const again = yield* remove(4);
      const afterAgain = yield* isMember;

      expect([first, older, again]).toEqual([true, false, true]);
      expect([afterOlder, afterAgain]).toEqual([true, false]);
    }).pipe(Effect.provide(layer())),
  );

  it.live("says whether a commit still has to be followed, without following it", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = uniqueWorkspace();
      const at = (version: number, allowSameVersion = false) => ({
        allowSameVersion,
        key: `Behind/${workspaceId}`,
        version,
        workspaceId,
      });

      const unknown = yield* store.isBehindVersion(at(1));
      expect(unknown).toBe(true);
      const applied = yield* store.applyAtVersion(at(2), Effect.void);
      expect(applied).toBe(true);
      const behind = yield* Effect.forEach(
        [at(1), at(2), at(2, true), at(3)],
        (mark) => store.isBehindVersion(mark),
        { concurrency: 1 },
      );
      expect(behind).toEqual([false, false, true, true]);
    }).pipe(Effect.provide(layer())),
  );

  it.live("keeps the mark back when the write fails, so it can be retried", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = uniqueWorkspace();
      const mark = { key: `Retry/${workspaceId}`, version: 1, workspaceId };
      const failure = new OperationalStoreError({ reason: "synthetic" });

      const failed = yield* store.applyAtVersion(mark, Effect.fail(failure)).pipe(Effect.flip);
      expect(failed).toEqual(failure);
      const retried = yield* store.applyAtVersion(mark, Effect.void);
      expect(retried).toBe(true);
    }).pipe(Effect.provide(layer())),
  );

  it.live("holds an older state back while a newer one is being written", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = uniqueWorkspace();
      const key = `Race/${workspaceId}`;
      const applied = yield* Ref.make<readonly number[]>([]);
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const record = (version: number) => Ref.update(applied, (all) => [...all, version]);

      const newer = yield* store
        .applyAtVersion(
          { key, version: 2, workspaceId },
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(finish)),
            Effect.andThen(record(2)),
          ),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(started);
      const older = yield* store
        .applyAtVersion({ key, version: 1, workspaceId }, record(1))
        .pipe(Effect.forkChild);
      yield* Effect.sleep("100 millis");
      yield* Deferred.succeed(finish, undefined);

      const newerApplied = yield* Fiber.join(newer);
      const olderApplied = yield* Fiber.join(older);
      const versions = yield* Ref.get(applied);
      expect([newerApplied, olderApplied]).toEqual([true, false]);
      expect(versions).toEqual([2]);
    }).pipe(Effect.provide(layer())),
  );

  it.live("forgets a workspace's marks when the workspace is erased", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = uniqueWorkspace();
      const mark = { key: `Erase/${workspaceId}`, version: 7, workspaceId };
      yield* store.applyAtVersion(mark, Effect.void);
      yield* store.deleteWorkspaceData(workspaceId);

      const recreated = yield* store.applyAtVersion({ ...mark, version: 1 }, Effect.void);
      expect(recreated).toBe(true);
    }).pipe(Effect.provide(layer())),
  );

  it.live("saving a record again never lifts its revocation", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = uniqueWorkspace();
      const visitor = {
        expiresAtMs: Date.UTC(2030, 0, 1),
        kind: "review" as const,
        metadataJson: "{}",
        resourceId: `rvb_${workspaceId}`,
        revoked: false,
        tokenHash: `hash_${workspaceId}`,
        workspaceId,
      };
      const key = {
        createdAtIso: "2026-12-20T00:00:00.000Z",
        id: `key_${workspaceId}`,
        lastUsedAtIso: null,
        name: "Key",
        prefix: "peal_sk",
        revoked: false,
        role: "editor" as const,
        scopes: ["workspace:read" as const],
        secretHash: `secret_${workspaceId}`,
        userId: "usr_marks",
        workspaceId,
      };
      const webhook = {
        createdAtIso: "2026-12-20T00:00:00.000Z",
        events: ["post.published" as const],
        id: `wh_${workspaceId}`,
        revoked: false,
        secretCiphertext: "sealed",
        url: "https://hooks.example/peal",
        workspaceId,
      };
      const saveAll = store
        .saveVisitorToken(visitor)
        .pipe(
          Effect.andThen(store.saveApiKey(key)),
          Effect.andThen(store.saveWebhookEndpoint(webhook)),
        );
      yield* saveAll;
      yield* store.revokeVisitorTokenByResource(workspaceId, "review", visitor.resourceId);
      yield* store.revokeApiKey(workspaceId, key.id);
      yield* store.revokeWebhookEndpoint(workspaceId, webhook.id);
      yield* saveAll;

      expect((yield* store.findVisitorTokenByHash(visitor.tokenHash))?.revoked).toBe(true);
      expect((yield* store.findApiKeyByHash(key.secretHash))?.revoked).toBe(true);
      const activeWebhooks = yield* store.listActiveWebhookEndpoints(workspaceId);
      expect(activeWebhooks).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );
});

describe.skipIf(!postgresUrl)("domain sync marks on an existing install", () => {
  it.live("adds the table to a database that was created without it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const schema = `marks_${crypto.randomUUID().replaceAll("-", "")}`;

      const outcome = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`CREATE SCHEMA ${sql(schema)}`;
            yield* sql`SELECT set_config('search_path', ${schema}, true)`;
            yield* ensureOperationalTables(sql);
            yield* sql`DROP TABLE peal_domain_sync_marks`;
            yield* ensureOperationalTables(sql);
            yield* sql`INSERT INTO peal_domain_sync_marks (mark_key, workspace_id, version) VALUES ('k', 'w', 1)`;

            return yield* Effect.fail("roll back");
          }),
        )
        .pipe(Effect.flip);

      expect(outcome).toBe("roll back");
    }).pipe(Effect.provide(postgresSql())),
  );
});
