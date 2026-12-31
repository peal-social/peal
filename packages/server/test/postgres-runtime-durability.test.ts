import * as Domain from "@alchemy.run/domain";
import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  PublishDispatcher,
  PublishDispatchFailed,
  SchedulePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { withAdvisoryLock } from "../src/auth/AdvisoryLock.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import {
  PlatformStore,
  PlatformStoreMemory,
  makePostgresPlatformStore,
} from "../src/db/PlatformStore.ts";
import { WriterFence } from "../src/db/WriterFence.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  PealRuntimePostgres,
  makeAdExecutorMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import {
  DOMAIN_CANCELLED_RETENTION_MS,
  DOMAIN_DELIVERY_RETENTION_MS,
  DOMAIN_RECEIPT_RETENTION_MS,
  DOMAIN_REWRITE_RETENTION_MS,
  invalidatePostgresObjectCacheForWorkspace,
  MaxCachedLength,
  PostgresDomainPlatformLayer,
  prunePostgresDomainRetentionOnce,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import {
  DEVELOPER_LOG_RETENTION_MS,
  runScheduledJobRetentionOnce,
} from "../src/workers/WorkerSupervisor.ts";
import { WriterFenceOpen } from "./support/postgres-writer.ts";

interface StoredDomainRow {
  at: number | null;
  value: string;
}

type DomainRowStore = Map<string, Map<string, StoredDomainRow>>;
type FakeSqlRow = Readonly<Record<string, boolean | number | string | null>>;
type FakeSqlParams = ReadonlyArray<unknown> | undefined;

const isString = Schema.is(Schema.String);
const isStrings = Schema.is(Schema.Array(Schema.String));
const isFiniteNumber = Schema.is(Schema.Finite);

const readParamString = (params: FakeSqlParams, index: number): string => {
  const value = params?.[index];

  return isString(value) ? value : "";
};

const readParamStrings = (params: FakeSqlParams, index: number): readonly string[] => {
  const value = params?.[index];

  return isStrings(value) ? value : [];
};

const readParamNumber = (params: FakeSqlParams, index: number): number | null => {
  const value = params?.[index];

  return isFiniteNumber(value) ? value : null;
};

const makeSqlConnectionError = (message: string): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({ cause: new Error(message), message }),
  });

const compareStringsAsc = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const ensureObjectRows = (
  rows: DomainRowStore,
  objectName: string,
): Map<string, StoredDomainRow> => {
  let map = rows.get(objectName);
  if (map === undefined) {
    map = new Map<string, StoredDomainRow>();
    rows.set(objectName, map);
  }

  return map;
};

const KEY_CONDITION =
  /key (>=|<|>|=) (?:\$(\d+)|'([^']*)')|starts_with\(key, \$(\d+)\)|"key" IN \(([^)]*)\)/gu;

/** Whether `key` passes the conditions a statement of the domain runtime puts on it. */
const matchesKeyConditions = (sqlText: string, params: FakeSqlParams, key: string): boolean => {
  const param = (position: string | undefined): string =>
    readParamString(params, Number(position) - 1);
  const holds = (text: string): boolean =>
    [...text.matchAll(KEY_CONDITION)].every(([, operator, bound, literalBound, prefix, list]) => {
      if (list !== undefined) {
        return list.split(",").some((item) => param(item.trim().slice(1)) === key);
      }
      if (prefix !== undefined) {
        return key.startsWith(param(prefix));
      }
      const expected = literalBound ?? param(bound);
      if (operator === "=") {
        return key === expected;
      }
      if (operator === ">=") {
        return key >= expected;
      }

      return operator === "<" ? key < expected : key > expected;
    });

  return sqlText.split(" UNION ALL ").some(holds);
};

interface DomainSqlMutation {
  readonly keys: readonly string[];
  readonly kind: "delete" | "insert";
  readonly object: string;
}

const makeDomainSqlLayer = (
  rows: DomainRowStore,
  hooks?: {
    readonly isDown?: (sqlText: string) => boolean;
    readonly onAfterInsert?: (
      inserted: readonly { readonly key: string; readonly object: string }[],
    ) => Effect.Effect<void, SqlError.SqlError>;
    readonly onBeforeInsert?: (
      entries: readonly { readonly key: string; readonly object: string }[],
    ) => Effect.Effect<void, SqlError.SqlError>;
  },
) => {
  const executedSql: string[] = [];
  const mutations: DomainSqlMutation[] = [];

  const execute = (
    sqlText: string,
    params: FakeSqlParams = [],
  ): Effect.Effect<readonly FakeSqlRow[], SqlError.SqlError> =>
    Effect.gen(function* () {
      const normalized = sqlText.replace(/\s+/gu, " ").trim();
      const upper = normalized.toUpperCase();
      executedSql.push(normalized);

      if (hooks?.isDown?.(normalized) === true) {
        return yield* makeSqlConnectionError("the database is restarting");
      }

      if (
        upper.startsWith("BEGIN") ||
        upper.startsWith("COMMIT") ||
        upper.startsWith("ROLLBACK") ||
        upper.startsWith("CREATE TABLE") ||
        upper.startsWith("CREATE INDEX") ||
        upper.startsWith("ALTER TABLE") ||
        upper.includes("PG_ADVISORY_XACT_LOCK")
      ) {
        return [];
      }

      if (upper.includes("AS MIGRATED")) {
        return [{ migrated: true }];
      }

      if (upper.includes("TO_REGCLASS(") && upper.includes("AS READY")) {
        return [{ ready: true }];
      }

      if (upper.includes("WHERE KEY = '~ALARM'")) {
        const includesCallbacks = upper.includes("KEY >= 'CB:'");
        const matched = new Set<string>();
        for (const [objectName, kv] of rows) {
          if (kv.has("~alarm")) {
            matched.add(objectName);
          }
          if (includesCallbacks) {
            for (const key of kv.keys()) {
              if (key.startsWith("cb:")) {
                matched.add(objectName);
                break;
              }
            }
          }
        }

        return globalThis.Array.from(matched, (object) => ({ object }));
      }

      if (
        /^SELECT key(?:, value)? FROM alchemy_domain_objects WHERE \(?object =/u.test(normalized)
      ) {
        const kv = rows.get(readParamString(params, 0)) ?? new Map<string, StoredDomainRow>();
        const limitMatch = /LIMIT \$(\d+)$/u.exec(normalized);
        const limit =
          limitMatch === null
            ? undefined
            : (readParamNumber(params, Number(limitMatch[1]) - 1) ?? undefined);
        const descending = normalized.includes("ORDER BY key DESC");
        const sorted = globalThis.Array.from(kv.entries())
          .filter(([key]) => matchesKeyConditions(normalized, params, key))
          .toSorted(([left], [right]) =>
            descending ? compareStringsAsc(right, left) : compareStringsAsc(left, right),
          );

        return (limit === undefined ? sorted : sorted.slice(0, limit)).map(([key, row]) => ({
          key,
          value: row.value,
        }));
      }

      if (upper.startsWith("INSERT INTO ALCHEMY_DOMAIN_OBJECTS")) {
        const pending: globalThis.Array<{
          readonly at: number | null;
          readonly key: string;
          readonly object: string;
          readonly value: string;
        }> = [];
        const rawParams = params ?? [];
        for (let index = 2; index + 1 < rawParams.length; index += 2) {
          pending.push({
            at: readParamNumber(rawParams, 1),
            key: readParamString(rawParams, index),
            object: readParamString(rawParams, 0),
            value: readParamString(rawParams, index + 1),
          });
        }
        const inserted = pending.map(({ key, object }) => ({ key, object }));

        if (hooks?.onBeforeInsert !== undefined && Array.isReadonlyArrayNonEmpty(inserted)) {
          yield* hooks.onBeforeInsert(inserted);
        }

        for (const row of pending) {
          ensureObjectRows(rows, row.object).set(row.key, { at: row.at, value: row.value });
        }
        if (Array.isReadonlyArrayNonEmpty(inserted)) {
          mutations.push({
            keys: inserted.map((row) => row.key),
            kind: "insert",
            object: inserted[0]?.object ?? "",
          });
        }

        if (hooks?.onAfterInsert !== undefined && Array.isReadonlyArrayNonEmpty(inserted)) {
          yield* hooks.onAfterInsert(inserted);
        }

        return [];
      }

      if (upper.startsWith("UPDATE ALCHEMY_DOMAIN_OBJECTS SET AT =")) {
        const now = readParamNumber(params, 0);
        const prefix = readParamString(params, 1);
        const cancelledOnly = upper.includes("AND VALUE =");
        const expectedValue = cancelledOnly ? readParamString(params, 2) : null;

        for (const kv of rows.values()) {
          for (const [key, row] of kv) {
            if (
              row.at === null &&
              key.startsWith(prefix) &&
              (!cancelledOnly || row.value === expectedValue)
            ) {
              row.at = now;
            }
          }
        }

        return [];
      }

      if (
        upper.startsWith("DELETE FROM ALCHEMY_DOMAIN_OBJECTS WHERE (OBJECT, KEY) IN") &&
        upper.includes("RETURNING OBJECT, KEY")
      ) {
        const cutoff = readParamNumber(params, 0) ?? 0;
        const prefix = readParamString(params, 1);
        const cancelledOnly = upper.includes("AND VALUE =");
        const completedRewriteOnly = upper.includes('"DONE":TRUE');
        const settledRevisionOnly = upper.includes("'REV-WAIT:'");
        const expectedValue = cancelledOnly ? readParamString(params, 2) : null;
        const limitParamIndex = cancelledOnly ? 3 : 2;
        const limit = readParamNumber(params, limitParamIndex) ?? 1000;
        const deleted: globalThis.Array<{ readonly key: string; readonly object: string }> = [];

        const ofObjects = /AND object ~ '([^']+)'/u.exec(normalized)?.[1];

        for (const [objectName, kv] of rows) {
          if (ofObjects !== undefined && !new RegExp(ofObjects, "u").test(objectName)) {
            continue;
          }
          for (const [key, row] of globalThis.Array.from(kv.entries())) {
            if (deleted.length >= limit) {
              break;
            }
            const matchesGuard =
              (!cancelledOnly || row.value === expectedValue) &&
              (!completedRewriteOnly || (row.value.includes('"done":true') && !kv.has("rw-job"))) &&
              (!settledRevisionOnly || !kv.has(`rev-wait:${key.slice(8)}`));
            if (row.at !== null && row.at < cutoff && key.startsWith(prefix) && matchesGuard) {
              kv.delete(key);
              deleted.push({ key, object: objectName });
            }
          }
          if (deleted.length >= limit) {
            break;
          }
        }

        return deleted;
      }

      if (upper.startsWith("DELETE FROM ALCHEMY_DOMAIN_OBJECTS WHERE OBJECT =")) {
        const objectName = readParamString(params, 0);
        const deletedKeys: string[] = [];
        const kv = rows.get(objectName);
        for (const key of readParamStrings(params, 1)) {
          deletedKeys.push(key);
          kv?.delete(key);
        }
        if (Array.isReadonlyArrayNonEmpty(deletedKeys)) {
          mutations.push({
            keys: deletedKeys,
            kind: "delete",
            object: objectName,
          });
        }

        return [];
      }

      return [];
    });

  const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
  const connection: Connection = {
    execute,
    executeRaw: execute,
    executeStream: () => Stream.empty,
    executeUnprepared: execute,
    executeValues: () => unsupported,
    executeValuesUnprepared: () => unsupported,
  };

  return {
    executedSql,
    layer: Layer.effect(
      SqlClient.SqlClient,
      SqlClient.make({
        acquirer: Effect.succeed(connection),
        compiler: PgClient.makeCompiler(),
        driver: "pg",
        spanAttributes: [],
      }).pipe(Effect.provide(Reactivity.layer)),
    ),
    mutations,
  };
};

type PublishDispatcherLayer = ReturnType<typeof makePublishDispatcherMemory>["layer"];

const buildPostgresRuntimeLayer = (
  sqlLayer: Layer.Layer<SqlClient.SqlClient>,
  dispatcherLayer: PublishDispatcherLayer,
) => {
  const base = Layer.mergeAll(
    ServerConfigTest(),
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
  );
  const betterAuth = PealBetterAuthLive.pipe(Layer.provide(base));
  const auth = AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, betterAuth)));
  const infra = Layer.mergeAll(
    base,
    betterAuth,
    TokenVaultLive.pipe(Layer.provide(base)),
    auth,
    SessionLive.pipe(Layer.provide(auth)),
    ReconnectAlertsLive.pipe(Layer.provide(base)),
    ErasureCascadeLive.pipe(Layer.provide(base)),
  );
  const deps = Layer.mergeAll(
    infra,
    makePaymentProviderMemory().layer,
    dispatcherLayer,
    makeAdExecutorMemory().layer,
    sqlLayer,
    WriterFenceOpen,
  );

  return Layer.mergeAll(deps, PealRuntimePostgres.pipe(Layer.provide(deps)));
};

const TEST_WS = WorkspaceId.make("ws_durability");
const TEST_OWNER = UserId.make("usr_durability");
const TEST_SOCIAL = SocialAccountId.make("soc_durability");
const PERSON_HEADERS = { headers: Headers.fromInput({ authorization: "Bearer dur_person" }) };
const OWNER_HEADERS = { headers: Headers.fromInput({ authorization: "Bearer dur_owner" }) };

const seedAuth = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const auth = yield* AuthService;
  yield* store.upsertMembership({
    email: "owner@durability.example",
    mfaEnabled: true,
    name: "Durability Owner",
    role: "owner",
    userId: TEST_OWNER,
    workspaceId: TEST_WS,
  });
  yield* auth.registerSession({
    secondFactor: true,
    token: "dur_person",
    userId: TEST_OWNER,
  });
  yield* auth.registerSession({
    role: "owner",
    secondFactor: true,
    token: "dur_owner",
    userId: TEST_OWNER,
    workspaceId: TEST_WS,
  });
});

const seedWorkspaceAndPost = (postId: string) =>
  Effect.gen(function* () {
    yield* seedAuth;
    const peal = yield* PealApi.Client;
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Durability Workspace",
        ownerId: TEST_OWNER,
        slug: "durability-workspace",
        timeZone: TimeZone.make("UTC"),
        workspaceId: TEST_WS,
      }),
      PERSON_HEADERS,
    );
    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "Durability Bluesky",
        externalAccountId: "did:plc:durability1",
        handle: "@durability",
        loginKind: null,
        platform: "bluesky",
        socialAccountId: TEST_SOCIAL,
        tokenExpiresAt: null,
        vaultRef: "vault_dur_1",
        workspaceId: TEST_WS,
      }),
      OWNER_HEADERS,
    );
    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: `idem_${postId}`,
        parts: [{ mediaIds: [], text: "Durability test post" }],
        postId: PostId.make(postId),
        targets: [
          {
            platform: "bluesky",
            socialAccountId: TEST_SOCIAL,
            targetId: PostTargetId.make(`tgt_${postId}`),
          },
        ],
        workspaceId: TEST_WS,
      }),
      OWNER_HEADERS,
    );
  });

const waitUntil = (
  predicate: () => Effect.Effect<boolean>,
  timeoutMs = 5_000,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const done = yield* predicate();
      if (done) {
        return true;
      }
      yield* Effect.sleep(Duration.millis(25));
    }

    return yield* predicate();
  });

const PostMetaSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Finite,
  }),
);

describe("PostgresClusterRuntime crash/interrupt/alarm safety, retention & lock hygiene", () => {
  it("D1: recovers stranded cb: callback work on restart even after ~alarm was deleted before crash", async () => {
    const rows: DomainRowStore = new Map();
    const enteredDispatcher = Deferred.makeUnsafe<void>();

    const hangingDispatcher = PublishDispatcher.toLayer(
      Effect.succeed({
        cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
        emitWebhook: () => Effect.succeed({ queued: true }),
        emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
        enqueueLiveVerification: () => Effect.succeed({ queued: true }),
        enqueueScheduledPublish: () =>
          Deferred.succeed(enteredDispatcher, undefined).pipe(Effect.andThen(Effect.never)),
      }),
    );

    const run1Layer = buildPostgresRuntimeLayer(makeDomainSqlLayer(rows).layer, hangingDispatcher);

    // Boot 1: schedule a post; policy starts firing (deleting ~alarm) and hangs mid-flight when process shuts down.
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(run1Layer);
          yield* Effect.gen(function* () {
            yield* seedWorkspaceAndPost("post_d1");
            const peal = yield* PealApi.Client;
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_d1"),
                scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );
            // Wait until the policy alarm has deleted ~alarm and entered the hanging external dispatcher.
            yield* Deferred.await(enteredDispatcher);
          }).pipe(Effect.provide(context));
        }),
      ),
    );

    // Confirm at least one object has stranded cb: rows without a ~alarm row after crash/shutdown.
    let strandedObjectsWithoutAlarm = 0;
    for (const kv of rows.values()) {
      const hasCb = globalThis.Array.from(kv.keys()).some((key) => key.startsWith("cb:"));
      if (hasCb && !kv.has("~alarm")) {
        strandedObjectsWithoutAlarm += 1;
      }
    }
    expect(strandedObjectsWithoutAlarm).toBeGreaterThan(0);

    // Boot 2: fresh PostgresClusterRuntime over the same persisted rows must discover cb: objects and finish dispatch.
    const memoryDispatcher = makePublishDispatcherMemory();
    const run2Layer = buildPostgresRuntimeLayer(
      makeDomainSqlLayer(rows).layer,
      memoryDispatcher.layer,
    );

    const dispatches = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(run2Layer);

          return yield* Effect.gen(function* () {
            const recovered = yield* waitUntil(() =>
              memoryDispatcher
                .getDispatches()
                .pipe(
                  Effect.map((items) =>
                    items.some(
                      (item) =>
                        item.kind === "enqueueScheduledPublish" && item.postId === "post_d1",
                    ),
                  ),
                ),
            );
            expect(recovered).toBe(true);

            return yield* memoryDispatcher.getDispatches();
          }).pipe(Effect.provide(context));
        }),
      ),
    );

    expect(
      dispatches.some(
        (item) => item.kind === "enqueueScheduledPublish" && item.postId === "post_d1",
      ),
    ).toBe(true);
  }, 20_000);

  it("D1b: delivers what fell due during a database outage, without a restart", async () => {
    const outage = { value: false };
    const dispatcher = makePublishDispatcherMemory();
    const sqlLayer = makeDomainSqlLayer(new Map(), { isDown: () => outage.value }).layer;
    const isQueued = (postId: string) =>
      dispatcher
        .getDispatches()
        .pipe(
          Effect.map((items) =>
            items.some((item) => item.kind === "enqueueScheduledPublish" && item.postId === postId),
          ),
        );

    const delivered = await Effect.runPromise(
      Effect.gen(function* () {
        yield* seedWorkspaceAndPost("post_d1b");
        const peal = yield* PealApi.Client;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: PostId.make("post_d1b"),
            scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: TEST_WS,
          }),
          OWNER_HEADERS,
        );
        // The command succeeded. The database goes away before its event is delivered.
        outage.value = true;
        yield* Effect.sleep("300 millis");
        const queuedMeanwhile = yield* isQueued("post_d1b");
        expect(queuedMeanwhile).toBe(false);
        outage.value = false;

        return yield* waitUntil(() => isQueued("post_d1b"));
      }).pipe(Effect.provide(buildPostgresRuntimeLayer(sqlLayer, dispatcher.layer)), Effect.scoped),
    );

    expect(delivered).toBe(true);
  }, 20_000);

  it("D1d: delivers a schedule and its webhook again when the job store fails for longer", async () => {
    const attempts = { publish: 0, webhook: 0 };
    const fail = Effect.fail(new PublishDispatchFailed({ reason: "the database is restarting" }));
    // Three attempts belong to one delivery, so the last of these fails in the second one.
    const flakyDispatcher = PublishDispatcher.toLayer(
      Effect.succeed({
        cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
        emitWebhook: () =>
          Effect.suspend(() => {
            attempts.webhook += 1;
            return attempts.webhook <= 4 ? fail : Effect.succeed({ queued: true });
          }),
        emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
        enqueueLiveVerification: () => Effect.succeed({ queued: true }),
        enqueueScheduledPublish: () =>
          Effect.suspend(() => {
            attempts.publish += 1;
            return attempts.publish <= 4 ? fail : Effect.succeed({ queued: true });
          }),
      }),
    );

    const delivered = await Effect.runPromise(
      Effect.gen(function* () {
        yield* seedWorkspaceAndPost("post_d1d");
        const peal = yield* PealApi.Client;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: PostId.make("post_d1d"),
            scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: TEST_WS,
          }),
          OWNER_HEADERS,
        );

        return yield* waitUntil(() =>
          Effect.sync(() => attempts.publish > 4 && attempts.webhook > 4),
        );
      }).pipe(
        Effect.provide(
          buildPostgresRuntimeLayer(makeDomainSqlLayer(new Map()).layer, flakyDispatcher),
        ),
        Effect.scoped,
      ),
    );

    expect(delivered).toBe(true);
  }, 20_000);

  it("D1c: finds pending work again when the database fails just after a start", async () => {
    const rows: DomainRowStore = new Map();
    const stuckDispatcher = PublishDispatcher.toLayer(
      Effect.succeed({
        cancelScheduledPublish: () => Effect.never,
        emitWebhook: () => Effect.never,
        emitWorkspaceEvent: () => Effect.never,
        enqueueLiveVerification: () => Effect.never,
        enqueueScheduledPublish: () => Effect.never,
      }),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* seedWorkspaceAndPost("post_d1c");
        const peal = yield* PealApi.Client;
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: PostId.make("post_d1c"),
            scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: TEST_WS,
          }),
          OWNER_HEADERS,
        );
        yield* Effect.sleep("300 millis");
      }).pipe(
        Effect.provide(buildPostgresRuntimeLayer(makeDomainSqlLayer(rows).layer, stuckDispatcher)),
        Effect.scoped,
      ),
    );

    // The server starts and lists the pending objects, but none can be loaded for a moment.
    const dispatcher = makePublishDispatcherMemory();
    const outageEndsAt = Date.now() + 1_000;
    const fake = makeDomainSqlLayer(rows, {
      isDown: (text) =>
        text.startsWith("SELECT key, value FROM alchemy_domain_objects") &&
        Date.now() < outageEndsAt,
    });
    const delivered = await Effect.runPromise(
      waitUntil(() =>
        dispatcher
          .getDispatches()
          .pipe(Effect.map((items) => items.some((item) => item.postId === "post_d1c"))),
      ).pipe(
        Effect.provide(buildPostgresRuntimeLayer(fake.layer, dispatcher.layer)),
        Effect.scoped,
      ),
    );

    expect(delivered).toBe(true);
  }, 20_000);

  it("D2: keeps SQL commit and cache update atomic under client interruption and drops cache on flush failure", async () => {
    const rows: DomainRowStore = new Map();
    const event2Committed = Deferred.makeUnsafe<void>();
    const releaseEvent2Reply = Deferred.makeUnsafe<void>();
    let heldOnce = false;
    let failNextEvent3Flush = false;

    const sqlFake = makeDomainSqlLayer(rows, {
      onAfterInsert: (inserted) =>
        Effect.gen(function* () {
          const hitEvent2 = inserted.some(
            (row) =>
              row.object === "Peal.PostAggregate/post_d2" && row.key === "event:000000000002",
          );
          if (hitEvent2 && !heldOnce) {
            heldOnce = true;
            yield* Deferred.succeed(event2Committed, undefined);
            yield* Deferred.await(releaseEvent2Reply);
          }

          const hitEvent3 = inserted.some(
            (row) =>
              row.object === "Peal.PostAggregate/post_d2" && row.key === "event:000000000003",
          );
          if (hitEvent3 && failNextEvent3Flush) {
            failNextEvent3Flush = false;
            return yield* makeSqlConnectionError(
              "Simulated TCP disconnect after PostgreSQL COMMIT",
            );
          }
        }),
    });

    const memoryDispatcher = makePublishDispatcherMemory();
    const layer = buildPostgresRuntimeLayer(sqlFake.layer, memoryDispatcher.layer);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(layer);
          yield* Effect.gen(function* () {
            yield* seedWorkspaceAndPost("post_d2");
            const peal = yield* PealApi.Client;

            // 1. Interrupt command fiber AFTER event 2 is written to Postgres and while awaiting the SQL reply.
            const scheduleAFiber = yield* Effect.forkChild(
              peal.SchedulePost(
                new SchedulePost({
                  postId: PostId.make("post_d2"),
                  scheduledAt: DateTime.makeUnsafe(Date.parse("2027-02-01T00:00:00Z")),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: TEST_WS,
                }),
                OWNER_HEADERS,
              ),
            );
            yield* Deferred.await(event2Committed);
            const interruptFiber = yield* Effect.forkChild(Fiber.interrupt(scheduleAFiber));
            yield* Effect.sleep(Duration.millis(20));
            yield* Deferred.succeed(releaseEvent2Reply, undefined);
            yield* Fiber.join(interruptFiber);

            // Next command must observe committed version 2 in cache and write event 3 (never overwrite event 2!).
            failNextEvent3Flush = true;
            const scheduleBExit = yield* Effect.exit(
              peal.SchedulePost(
                new SchedulePost({
                  postId: PostId.make("post_d2"),
                  scheduledAt: DateTime.makeUnsafe(Date.parse("2027-03-01T00:00:00Z")),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: TEST_WS,
                }),
                OWNER_HEADERS,
              ),
            );
            expect(Exit.isFailure(scheduleBExit)).toBe(true);

            // 2. Because event 3's flush failed AFTER Postgres committed, cache was dropped.
            // A subsequent command must reload authoritative version 3 from Postgres and append event 4!
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_d2"),
                scheduledAt: DateTime.makeUnsafe(Date.parse("2027-04-01T00:00:00Z")),
                timeZone: TimeZone.make("UTC"),
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );

            const postRows = rows.get("Peal.PostAggregate/post_d2");
            expect(postRows).toBeDefined();
            const metaRaw = postRows?.get("meta")?.value ?? "";
            const meta = Schema.decodeSync(PostMetaSchema)(metaRaw);
            expect(meta.version).toBe(4);
            expect(postRows?.has("event:000000000001")).toBe(true);
            expect(postRows?.has("event:000000000002")).toBe(true);
            expect(postRows?.has("event:000000000003")).toBe(true);
            expect(postRows?.has("event:000000000004")).toBe(true);
            expect(postRows?.get("event:000000000002")?.value).toContain("2027-02-01");
            expect(postRows?.get("event:000000000003")?.value).toContain("2027-03-01");
            expect(postRows?.get("event:000000000004")?.value).toContain("2027-04-01");
          }).pipe(Effect.provide(context));
        }),
      ),
    );
  });

  it("D2b: gives up the objects used longest ago once they hold too much text together", async () => {
    const countLoads = async (maxCachedLength?: number) => {
      const fake = makeDomainSqlLayer(new Map());
      const layer = buildPostgresRuntimeLayer(fake.layer, makePublishDispatcherMemory().layer).pipe(
        Layer.provide(
          maxCachedLength === undefined
            ? Layer.empty
            : Layer.succeed(MaxCachedLength, maxCachedLength),
        ),
      );
      const loads = () => fake.executedSql.filter((text) => text.includes(" UNION ALL ")).length;

      return Effect.runPromise(
        Effect.gen(function* () {
          yield* seedWorkspaceAndPost("post_cache");
          const peal = yield* PealApi.Client;
          const read = peal.WorkspaceMembers.get(TEST_WS, OWNER_HEADERS);
          yield* waitUntil(() =>
            read.pipe(
              Effect.orDie,
              Effect.map((view) => view !== null),
            ),
          );
          yield* Effect.sleep(Duration.millis(300));
          const before = loads();
          const members = yield* read;
          yield* read;

          return { loaded: loads() - before, members: Object.keys(members?.members ?? {}) };
        }).pipe(Effect.provide(layer), Effect.scoped),
      );
    };

    // Kept in memory, the list is not read again. With no room at all, each read loads it.
    expect(await countLoads()).toEqual({ loaded: 0, members: [TEST_OWNER] });
    expect(await countLoads(1)).toEqual({ loaded: 2, members: [TEST_OWNER] });
  });

  it("D3: scheduling a new alarm does not interrupt an already-firing external call on the same object", async () => {
    const rows: DomainRowStore = new Map();
    const firstCallStarted = Deferred.makeUnsafe<void>();
    const releaseFirstCall = Deferred.makeUnsafe<void>();
    let startedCount = 0;
    let completedCount = 0;
    let interruptedCount = 0;

    const controlledDispatcher = PublishDispatcher.toLayer(
      Effect.succeed({
        cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
        emitWebhook: () => Effect.succeed({ queued: true }),
        emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
        enqueueLiveVerification: () => Effect.succeed({ queued: true }),
        enqueueScheduledPublish: () =>
          Effect.gen(function* () {
            startedCount += 1;
            const callNumber = startedCount;
            if (callNumber === 1) {
              yield* Deferred.succeed(firstCallStarted, undefined);
              yield* Deferred.await(releaseFirstCall);
            }
            completedCount += 1;

            return { queued: true };
          }).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                interruptedCount += 1;
              }),
            ),
          ),
      }),
    );

    const layer = buildPostgresRuntimeLayer(makeDomainSqlLayer(rows).layer, controlledDispatcher);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(layer);
          yield* Effect.gen(function* () {
            yield* seedWorkspaceAndPost("post_d3");
            const peal = yield* PealApi.Client;

            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_d3"),
                scheduledAt: DateTime.makeUnsafe(Date.parse("2027-05-01T00:00:00Z")),
                timeZone: TimeZone.make("UTC"),
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );
            yield* Deferred.await(firstCallStarted);

            // Trigger a second event on the same post while the first policy dispatch is still in flight.
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_d3"),
                scheduledAt: DateTime.makeUnsafe(Date.parse("2027-06-01T00:00:00Z")),
                timeZone: TimeZone.make("UTC"),
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );

            // Give the runtime time to stage and re-arm the policy alarm for the second event.
            yield* Effect.sleep(Duration.millis(100));
            expect(interruptedCount).toBe(0);

            yield* Deferred.succeed(releaseFirstCall, undefined);
            const allFinished = yield* waitUntil(() => Effect.sync(() => completedCount >= 2));
            expect(allFinished).toBe(true);
            expect(interruptedCount).toBe(0);
            expect(completedCount).toBeGreaterThanOrEqual(2);
          }).pipe(Effect.provide(context));
        }),
      ),
    );
  });

  it.effect(
    "D7: prunePostgresDomainRetentionOnce sweeps expired dedupe prefixes using upstream windows and preserves active/domain rows",
    () =>
      Effect.gen(function* () {
        const rows: DomainRowStore = new Map();
        const now = yield* Clock.currentTimeMillis;
        const postObj = ensureObjectRows(rows, "Peal.PostAggregate/post_ret");
        const policyObj = ensureObjectRows(rows, "Peal.PostDispatchPolicy/post_ret");
        const snapshotObj = ensureObjectRows(rows, "Peal.PostMetricSnapshotAggregate/snap_ret");
        const activeRewriteObj = ensureObjectRows(
          rows,
          "Peal.PostMetricSnapshotAggregate/snap_busy",
        );
        const viewObj = ensureObjectRows(rows, "Peal.WorkspaceAnalyticsViewV1/ws_ret");

        // Expired rows (past upstream 30d / 7d windows)
        postObj.set("receipt:cmd_old", {
          at: now - DOMAIN_RECEIPT_RETENTION_MS - 1_000,
          value: '{"ok":true}',
        });
        postObj.set("decided:dec_old", {
          at: now - DOMAIN_RECEIPT_RETENTION_MS - 1_000,
          value: '{"ok":true}',
        });
        policyObj.set("seen:del_old", {
          at: now - DOMAIN_DELIVERY_RETENTION_MS - 1_000,
          value: "true",
        });
        postObj.set("scheduled:cancelled_old", {
          at: now - DOMAIN_CANCELLED_RETENTION_MS - 1_000,
          value: JSON.stringify("cancelled"),
        });
        snapshotObj.set("rw:prune_aged:youtube:2026-10-01T10", {
          at: now - DOMAIN_REWRITE_RETENTION_MS - 1_000,
          value: '{"result":{"changed":1},"status":{"done":true,"sent":[]}}',
        });
        viewObj.set("revised:root_old|src_old", {
          at: now - DOMAIN_REWRITE_RETENTION_MS - 1_000,
          value: '{"at":1}',
        });

        // Rows that MUST be preserved
        postObj.set("receipt:cmd_recent", {
          at: now - DOMAIN_RECEIPT_RETENTION_MS + 60_000,
          value: '{"ok":true}',
        });
        policyObj.set("seen:del_recent", {
          at: now - DOMAIN_DELIVERY_RETENTION_MS + 60_000,
          value: "true",
        });
        postObj.set("scheduled:active_old", {
          at: now - DOMAIN_CANCELLED_RETENTION_MS - 60_000,
          value: JSON.stringify("job_token_active"),
        });
        postObj.set("event:000000000001", {
          at: now - DOMAIN_RECEIPT_RETENTION_MS * 10,
          value: '{"event":{"_tag":"PostCreated"}}',
        });
        postObj.set("receipt:cmd_null_at", {
          at: null,
          value: '{"ok":true}',
        });
        snapshotObj.set("rw:prune_aged:youtube:2026-12-20T10", {
          at: now - DOMAIN_REWRITE_RETENTION_MS + 60_000,
          value: '{"result":{"changed":0},"status":{"done":true,"sent":[]}}',
        });
        snapshotObj.set("rw:incomplete_old", {
          at: now - DOMAIN_REWRITE_RETENTION_MS - 1_000,
          value: '{"status":{"done":false}}',
        });
        activeRewriteObj.set("rw-job", {
          at: now,
          value: '{"id":"in_flight"}',
        });
        activeRewriteObj.set("rw:blocked_old", {
          at: now - DOMAIN_REWRITE_RETENTION_MS - 1_000,
          value: '{"result":{"changed":0},"status":{"done":true,"sent":[]}}',
        });
        viewObj.set("revised:root_recent|src_recent", {
          at: now - DOMAIN_REWRITE_RETENTION_MS + 60_000,
          value: '{"at":1}',
        });
        viewObj.set("rev-wait:root_busy|src_busy", {
          at: now,
          value: '{"at":1}',
        });
        viewObj.set("entry:000000000001", { at: now - 1_000, value: '{"state":{}}' });
        viewObj.set("in:000000000001", { at: now - 1_000, value: '{"delivery":{}}' });
        const adsViewObj = ensureObjectRows(rows, "Peal.WorkspaceAdsView/ws_ret");
        adsViewObj.set("in:000000000001", { at: now - 1_000, value: '{"delivery":{}}' });
        adsViewObj.set("rev:AdAccount/ad_ret|000000000001", { at: now - 1_000, value: "{}" });
        const postsViewObj = ensureObjectRows(rows, "Peal.WorkspacePostsView/ws_ret");
        postsViewObj.set("in:000000000001", { at: now - 1_000, value: '{"delivery":{}}' });
        viewObj.set("revised:root_busy|src_busy", {
          at: now - DOMAIN_REWRITE_RETENTION_MS - 1_000,
          value: '{"at":1}',
        });

        const sqlFake = makeDomainSqlLayer(rows);
        const summary = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const fence = yield* WriterFence;

          return yield* prunePostgresDomainRetentionOnce(sql, fence);
        }).pipe(Effect.provide([sqlFake.layer, WriterFenceOpen]));

        expect(summary.receiptsPruned).toBe(2);
        expect(summary.deliveriesPruned).toBe(1);
        expect(summary.cancelledPruned).toBe(1);
        expect(summary.rewritesPruned).toBe(2);
        expect(summary.viewEntriesPruned).toBe(4);
        expect(summary.totalPruned).toBe(10);

        expect(postObj.has("receipt:cmd_old")).toBe(false);
        expect(postObj.has("decided:dec_old")).toBe(false);
        expect(policyObj.has("seen:del_old")).toBe(false);
        expect(postObj.has("scheduled:cancelled_old")).toBe(false);
        expect(snapshotObj.has("rw:prune_aged:youtube:2026-10-01T10")).toBe(false);
        expect(viewObj.has("revised:root_old|src_old")).toBe(false);

        expect(postObj.has("receipt:cmd_recent")).toBe(true);
        expect(policyObj.has("seen:del_recent")).toBe(true);
        expect(postObj.has("scheduled:active_old")).toBe(true);
        expect(postObj.has("event:000000000001")).toBe(true);
        expect(snapshotObj.has("rw:prune_aged:youtube:2026-12-20T10")).toBe(true);
        expect(snapshotObj.has("rw:incomplete_old")).toBe(true);
        expect(activeRewriteObj.has("rw:blocked_old")).toBe(true);
        expect(viewObj.has("entry:000000000001")).toBe(false);
        // Only the views that list statistics and ad accounts do without a log of what they took in.
        expect(viewObj.has("in:000000000001")).toBe(false);
        expect(adsViewObj.size).toBe(0);
        expect(postsViewObj.has("in:000000000001")).toBe(true);
        expect(viewObj.has("revised:root_recent|src_recent")).toBe(true);
        expect(viewObj.has("revised:root_busy|src_busy")).toBe(true);
        // NULL-timestamp row was stamped with `now` rather than deleted prematurely.
        expect(postObj.get("receipt:cmd_null_at")?.at).toBe(now);
      }),
  );

  it.effect(
    "D8: retention worker prunes old developer logs and expired OAuth states, fingerprints, idempotency keys, connect sessions, and domain dedupe rows",
    () =>
      Effect.gen(function* () {
        const domainRows: DomainRowStore = new Map();
        const sqlFake = makeDomainSqlLayer(domainRows);
        const fullLayer = Layer.mergeAll(
          OperationalStoreMemory,
          PlatformStoreMemory,
          sqlFake.layer,
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const platform = yield* PlatformStore;
          const baseMs = yield* Clock.currentTimeMillis;

          // Seed old + recent developer logs
          yield* store.recordDeveloperLog({
            createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(baseMs)),
            endpoint: "/v1/posts",
            id: "dlog_old",
            kind: "api",
            latencyMs: 12,
            method: "POST",
            requestSummary: "{}",
            responseSummary: "{}",
            statusCode: 201,
            workspaceId: "ws_ret",
          });

          // Seed expired + active OAuth PKCE states
          yield* store.saveOAuthState({
            codeVerifier: "pkce_expired_synthetic",
            connectTokenHash: null,
            expiresAtMs: baseMs + 60_000,
            kind: "social",
            provider: "x",
            redirectAfter: "/ws_ret/channels",
            state: "st_expired",
            workspaceId: "ws_ret",
          });

          // Seed expired publish fingerprint (23h TTL)
          yield* store.checkAndRecordFingerprint({
            fingerprint: "fp_expired",
            postId: "post_fp_1",
            targetId: "tgt_fp_1",
            ttlMs: 23 * 60 * 60 * 1000,
            workspaceId: "ws_ret",
          });

          // Seed expired idempotency key (24h TTL) & expired connect session
          yield* platform.storeIdempotencyResponse({
            key: "idem_expired",
            method: "POST",
            path: "/v1/posts",
            requestHash: "hash_old",
            responseJson: '{"ok":true}',
            statusCode: 201,
            workspaceId: "ws_ret",
          });
          yield* platform.createConnectSession({
            connectUrl: "https://app.peal.example/connect/cs_old",
            credentialsMode: "managed_oauth",
            headless: false,
            id: "cs_old",
            platform: "linkedin",
            profileId: "prf_ret",
            redirectUrl: "https://customer.example/cb",
            scopes: ["w_member_social"],
            ttlSeconds: 600,
            workspaceId: "ws_ret",
          });

          // Seed expired domain dedupe row
          ensureObjectRows(domainRows, "Peal.PostAggregate/post_ret_w").set("seen:del_1", {
            at: baseMs,
            value: "true",
          });

          // Advance 31 days past all retention & expiry windows
          yield* TestClock.adjust(
            Duration.millis(DEVELOPER_LOG_RETENTION_MS + 24 * 60 * 60 * 1000),
          );
          const recentNowMs = yield* Clock.currentTimeMillis;

          // Seed active / recent rows that must survive pruning
          yield* store.recordDeveloperLog({
            createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(recentNowMs)),
            endpoint: "/v1/posts",
            id: "dlog_recent",
            kind: "api",
            latencyMs: 8,
            method: "POST",
            requestSummary: "{}",
            responseSummary: "{}",
            statusCode: 201,
            workspaceId: "ws_ret",
          });
          yield* store.saveOAuthState({
            codeVerifier: "pkce_active_synthetic",
            connectTokenHash: null,
            expiresAtMs: recentNowMs + 600_000,
            kind: "social",
            provider: "x",
            redirectAfter: "/ws_ret/channels",
            state: "st_active",
            workspaceId: "ws_ret",
          });
          yield* store.checkAndRecordFingerprint({
            fingerprint: "fp_active",
            postId: "post_fp_2",
            targetId: "tgt_fp_2",
            ttlMs: 23 * 60 * 60 * 1000,
            workspaceId: "ws_ret",
          });
          yield* platform.storeIdempotencyResponse({
            key: "idem_active",
            method: "POST",
            path: "/v1/posts",
            requestHash: "hash_active",
            responseJson: '{"ok":true}',
            statusCode: 201,
            workspaceId: "ws_ret",
          });
          yield* platform.createConnectSession({
            connectUrl: "https://app.peal.example/connect/cs_active",
            credentialsMode: "managed_oauth",
            headless: false,
            id: "cs_active",
            platform: "linkedin",
            profileId: "prf_ret",
            redirectUrl: "https://customer.example/cb",
            scopes: ["w_member_social"],
            ttlSeconds: 3600,
            workspaceId: "ws_ret",
          });

          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(WriterFenceOpen),
          );

          expect(summary.developerLogsPruned).toBe(1);
          expect(summary.oauthStatesPruned).toBe(1);
          expect(summary.publishFingerprintsPruned).toBe(1);
          expect(summary.idempotencyKeysPruned).toBe(1);
          expect(summary.connectSessionsPruned).toBe(1);
          expect(summary.domainDedupeRowsPruned).toBe(1);

          const remainingLogs = yield* store.listDeveloperLogs("ws_ret", 20);
          const expiredOAuthState = yield* store.peekOAuthState("st_expired");
          const activeOAuthState = yield* store.peekOAuthState("st_active");
          const expiredConnectSession = yield* platform.getConnectSession("ws_ret", "cs_old");
          const activeConnectSession = yield* platform.getConnectSession("ws_ret", "cs_active");

          expect(remainingLogs.map((entry) => entry.id)).toEqual(["dlog_recent"]);
          expect(expiredOAuthState).toBeNull();
          expect(activeOAuthState).not.toBeNull();
          expect(Option.isNone(expiredConnectSession)).toBe(true);
          expect(Option.isSome(activeConnectSession)).toBe(true);
          const activeIdem = yield* platform.checkIdempotencyKey({
            key: "idem_active",
            method: "POST",
            path: "/v1/posts",
            requestHash: "hash_active",
            workspaceId: "ws_ret",
          });
          expect(activeIdem.kind).toBe("replay");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "D8+D9 (Postgres SQL): OperationalStorePostgres & PlatformStore emit retention deletes and reset replayed_at = NULL on DLQ conflict",
    () =>
      Effect.gen(function* () {
        const executedQueries: string[] = [];
        const dlqRows = new Map<
          string,
          {
            attempts: number;
            delivery_id: string;
            endpoint_id: string;
            endpoint_url: string;
            event_id: string;
            event_type: string;
            last_error: string;
            last_status_code: number | null;
            payload_json: string;
            quarantined_at: string;
            replayed_at: string | null;
            workspace_id: string;
          }
        >();

        const execute = (
          sqlText: string,
          params: FakeSqlParams = [],
        ): Effect.Effect<readonly FakeSqlRow[], SqlError.SqlError> =>
          Effect.sync(() => {
            const normalized = sqlText.replace(/\s+/gu, " ").trim();
            executedQueries.push(normalized);

            if (normalized.includes("AS ready")) {
              return [{ ready: true }];
            }

            if (normalized.includes("SELECT count(*)::int AS deleted_count FROM deleted")) {
              return [{ deleted_count: 3 }];
            }

            if (normalized.startsWith("INSERT INTO peal_webhook_dlq")) {
              const deliveryId = readParamString(params, 0);
              const existing = dlqRows.get(deliveryId);
              const resetsReplayedAt = normalized.includes("replayed_at = NULL");
              dlqRows.set(deliveryId, {
                attempts: readParamNumber(params, 9) ?? 1,
                delivery_id: deliveryId,
                endpoint_id: readParamString(params, 2),
                endpoint_url: readParamString(params, 3),
                event_id: readParamString(params, 4),
                event_type: readParamString(params, 5),
                last_error: readParamString(params, 8),
                last_status_code: readParamNumber(params, 7),
                payload_json: readParamString(params, 6),
                quarantined_at: readParamString(params, 10),
                replayed_at:
                  existing !== undefined && !resetsReplayedAt ? existing.replayed_at : null,
                workspace_id: readParamString(params, 1),
              });

              return [];
            }

            if (normalized.startsWith("UPDATE peal_webhook_dlq SET replayed_at =")) {
              const now = readParamString(params, 0);
              const workspaceId = readParamString(params, 1);
              const deliveryId = readParamString(params, 2);
              const row = dlqRows.get(deliveryId);
              if (row !== undefined && row.workspace_id === workspaceId) {
                row.replayed_at = now;
              }

              return [];
            }

            if (normalized.includes("FROM peal_webhook_dlq WHERE workspace_id =")) {
              const workspaceId = readParamString(params, 0);
              const endpointId = readParamString(params, 1);
              const deliveryId = readParamString(params, 2);
              const row = dlqRows.get(deliveryId);

              return row !== undefined &&
                row.workspace_id === workspaceId &&
                row.endpoint_id === endpointId
                ? [row]
                : [];
            }

            return [];
          });

        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const connection: Connection = {
          execute,
          executeRaw: execute,
          executeStream: () => Stream.empty,
          executeUnprepared: execute,
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };

        const sqlClient = yield* SqlClient.make({
          acquirer: Effect.succeed(connection),
          compiler: PgClient.makeCompiler(),
          driver: "pg",
          spanAttributes: [],
        }).pipe(Effect.provide(Reactivity.layer));

        const sqlLayer = Layer.succeed(SqlClient.SqlClient, sqlClient);
        const opStoreLayer = OperationalStorePostgres.pipe(
          Layer.provide([sqlLayer, WriterFenceOpen]),
        );
        const platformStore = yield* makePostgresPlatformStore(sqlClient);
        const nowMs = yield* Clock.currentTimeMillis;

        // Verify Postgres prune methods execute targeted deletes
        const opResults = yield* Effect.gen(function* () {
          const opStore = yield* OperationalStore;
          const logs = yield* opStore.pruneOldDeveloperLogs(nowMs - DEVELOPER_LOG_RETENTION_MS);
          const states = yield* opStore.pruneExpiredOAuthStates(nowMs);
          const fps = yield* opStore.pruneExpiredPublishFingerprints(nowMs);

          return { fps, logs, states };
        }).pipe(Effect.provide(opStoreLayer));

        const idempPruned = yield* platformStore.pruneExpiredIdempotencyKeys(nowMs);
        const sessionsPruned = yield* platformStore.pruneExpiredConnectSessions(nowMs);

        expect(opResults).toEqual({ fps: 3, logs: 3, states: 3 });
        expect(idempPruned).toBe(3);
        expect(sessionsPruned).toBe(3);
        expect(
          executedQueries.some((query) => query.includes("DELETE FROM peal_developer_logs")),
        ).toBe(true);
        expect(
          executedQueries.some((query) => query.includes("DELETE FROM peal_oauth_states")),
        ).toBe(true);
        expect(
          executedQueries.some((query) => query.includes("DELETE FROM peal_publish_fingerprints")),
        ).toBe(true);
        expect(
          executedQueries.some((query) => query.includes("DELETE FROM peal_idempotency_keys")),
        ).toBe(true);
        expect(
          executedQueries.some((query) => query.includes("DELETE FROM peal_connect_sessions")),
        ).toBe(true);

        // D9: Re-quarantining a previously replayed webhook delivery must reset replayed_at = NULL.
        yield* platformStore.quarantineWebhookDelivery({
          attempts: 3,
          deliveryId: "whd_requeue_1",
          endpointId: "ep_1",
          endpointUrl: "https://hook.example/wh",
          eventId: "evt_1",
          eventType: "post.published",
          lastError: "500 Internal Server Error",
          lastStatusCode: 500,
          payloadJson: "{}",
          workspaceId: "ws_dlq",
        });
        yield* platformStore.markWebhookDlqReplayed("ws_dlq", "whd_requeue_1");

        const afterReplay = yield* platformStore.getWebhookDlqEntry({
          workspaceId: "ws_dlq",
          endpointId: "ep_1",
          deliveryId: "whd_requeue_1",
        });
        expect(Option.isSome(afterReplay) && afterReplay.value.replayedAt !== null).toBe(true);

        yield* platformStore.quarantineWebhookDelivery({
          attempts: 4,
          deliveryId: "whd_requeue_1",
          endpointId: "ep_1",
          endpointUrl: "https://hook.example/wh",
          eventId: "evt_1",
          eventType: "post.published",
          lastError: "502 Bad Gateway",
          lastStatusCode: 502,
          payloadJson: "{}",
          workspaceId: "ws_dlq",
        });

        const afterRequarantine = yield* platformStore.getWebhookDlqEntry({
          workspaceId: "ws_dlq",
          endpointId: "ep_1",
          deliveryId: "whd_requeue_1",
        });
        expect(Option.isSome(afterRequarantine)).toBe(true);
        if (Option.isSome(afterRequarantine)) {
          expect(afterRequarantine.value.replayedAt).toBeNull();
          expect(afterRequarantine.value.attempts).toBe(4);
          expect(afterRequarantine.value.lastStatusCode).toBe(502);
        }
        expect(
          executedQueries.some(
            (query) =>
              query.includes("INSERT INTO peal_webhook_dlq") &&
              query.includes("replayed_at = NULL"),
          ),
        ).toBe(true);
      }),
  );

  it.effect(
    "D9: auth withAdvisoryLock retries pg_advisory_unlock_all and terminates backend when unlock fails",
    () =>
      Effect.gen(function* () {
        const statements: string[] = [];

        const runQuery = (sqlText: string) => {
          const normalized = sqlText.replace(/\s+/gu, " ").trim();
          statements.push(normalized);
          if (normalized.includes("pg_advisory_unlock(")) {
            return Effect.fail(makeSqlConnectionError("statement timeout during unlock"));
          }
          if (normalized.includes("pg_advisory_unlock_all()")) {
            return Effect.fail(makeSqlConnectionError("session unlock_all failed"));
          }

          return Effect.succeed([]);
        };

        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const connection: Connection = {
          execute: runQuery,
          executeRaw: runQuery,
          executeStream: () => Stream.empty,
          executeUnprepared: runQuery,
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };

        const sqlLayer = Layer.effect(
          SqlClient.SqlClient,
          SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer)),
        );

        const fiber = yield* Effect.forkChild(
          withAdvisoryLock("meta_ads_write:act_d9", Effect.succeed("locked_ok")).pipe(
            Effect.provide(sqlLayer),
          ),
        );
        yield* TestClock.adjust("50 millis");
        const result = yield* Fiber.join(fiber);

        expect(result).toBe("locked_ok");
        expect(statements[0]).toBe("SELECT pg_advisory_lock(hashtextextended($1, 0))");
        expect(statements.some((query) => query.includes("pg_advisory_unlock("))).toBe(true);
        expect(
          statements.filter((query) => query.includes("pg_advisory_unlock_all()")),
        ).toHaveLength(2);
        expect(
          statements.some((query) => query.includes("pg_terminate_backend(pg_backend_pid())")),
        ).toBe(true);
      }),
  );

  it("D10: keeps ~alarm and single-node drain leases in memory with zero steady-state SQL writes/deletes and self-cleans legacy ~alarm on cold restart", async () => {
    const EPHEMERAL_AND_ALARM_KEYS = new Set([
      "~alarm",
      "outbox-lease",
      "inbox-lease",
      "drain-lease",
    ]);

    const hasPendingCallbacks = (store: DomainRowStore): boolean => {
      for (const kv of store.values()) {
        for (const key of kv.keys()) {
          if (key.startsWith("cb:")) {
            return true;
          }
        }
      }
      return false;
    };

    const summarizeMutations = (list: readonly DomainSqlMutation[]) => {
      let inserts = 0;
      let deletes = 0;
      let alarmStatements = 0;
      let outboxLeaseStatements = 0;
      let inboxLeaseStatements = 0;
      let drainLeaseStatements = 0;
      let ephemeralOnlyStatements = 0;

      for (const mutation of list) {
        if (mutation.kind === "insert") {
          inserts += 1;
        } else {
          deletes += 1;
        }
        if (mutation.keys.includes("~alarm")) alarmStatements += 1;
        if (mutation.keys.includes("outbox-lease")) outboxLeaseStatements += 1;
        if (mutation.keys.includes("inbox-lease")) inboxLeaseStatements += 1;
        if (mutation.keys.includes("drain-lease")) drainLeaseStatements += 1;
        if (mutation.keys.every((key) => EPHEMERAL_AND_ALARM_KEYS.has(key))) {
          ephemeralOnlyStatements += 1;
        }
      }

      return {
        alarmStatements,
        deletes,
        drainLeaseStatements,
        ephemeralOnlyStatements,
        inboxLeaseStatements,
        inserts,
        outboxLeaseStatements,
        total: inserts + deletes,
      };
    };

    // Part 1: Full Peal SchedulePost -> PostAggregate + PostDispatchPolicy + WorkspacePostsView
    const pealRows: DomainRowStore = new Map();
    const pealSql = makeDomainSqlLayer(pealRows);
    const pealDispatcher = makePublishDispatcherMemory();
    const pealLayer = buildPostgresRuntimeLayer(pealSql.layer, pealDispatcher.layer);

    const scheduleSummary = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(pealLayer);
          return yield* Effect.gen(function* () {
            yield* seedWorkspaceAndPost("post_d10");
            const peal = yield* PealApi.Client;

            const setupSettled = yield* waitUntil(() =>
              peal.WorkspacePosts.get(TEST_WS, OWNER_HEADERS).pipe(
                Effect.orDie,
                Effect.map(
                  (view) => view?.posts["post_d10"] !== undefined && !hasPendingCallbacks(pealRows),
                ),
              ),
            );
            expect(setupSettled).toBe(true);

            const mutationsBefore = pealSql.mutations.length;

            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_d10"),
                scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );

            const scheduleSettled = yield* waitUntil(() =>
              Effect.gen(function* () {
                const dispatches = yield* pealDispatcher.getDispatches();
                const hasDispatch = dispatches.some(
                  (item) => item.kind === "enqueueScheduledPublish" && item.postId === "post_d10",
                );
                if (!hasDispatch || hasPendingCallbacks(pealRows)) {
                  return false;
                }
                const view = yield* peal.WorkspacePosts.get(TEST_WS, OWNER_HEADERS).pipe(
                  Effect.orDie,
                );

                return view?.posts["post_d10"]?.status === "scheduled";
              }),
            );
            expect(scheduleSettled).toBe(true);

            return summarizeMutations(pealSql.mutations.slice(mutationsBefore));
          }).pipe(Effect.provide(context));
        }),
      ),
    );

    // Part 2: Projection drain-lease + Policy inbox-lease + Aggregate outbox-lease
    class ProbeBumped extends Domain.Event("ProbeBumped", {
      probeId: Schema.String,
      seq: Schema.Int,
    }) {}
    class BumpProbe extends Domain.Command("BumpProbe", {
      events: [ProbeBumped],
      input: { probeId: Schema.String, seq: Schema.Int },
    }) {}
    class LeaseProbe extends Domain.Aggregate("LeaseProbe", {
      commands: [BumpProbe],
      decide: {
        BumpProbe: (_, { probeId, seq }) => [new ProbeBumped({ probeId, seq })],
      },
      evolve: {
        ProbeBumped: (state, { seq }) => state + seq,
      },
      id: Schema.String,
      initial: 0,
      keyOf: ({ probeId }) => probeId,
      state: Schema.Int,
    }) {}
    class LeaseProbePolicy extends Domain.Policy("LeaseProbePolicy", {
      from: [LeaseProbe],
      on: [ProbeBumped],
    }) {}
    class LeaseProbeProjection extends Domain.Projection("LeaseProbeProjection", {
      from: [LeaseProbe],
      key: LeaseProbe,
      on: [ProbeBumped],
    }) {}
    class LeaseProbeModel extends Domain.Model("LeaseProbeModel", {
      aggregates: [LeaseProbe],
      policies: [LeaseProbePolicy],
      projections: [LeaseProbeProjection],
    }) {}

    const probeRows: DomainRowStore = new Map();
    const probeSql = makeDomainSqlLayer(probeRows);
    const policySeen: number[] = [];
    const projectionSeen: number[] = [];

    const makeProbeLayer = (sqlLayer: Layer.Layer<SqlClient.SqlClient>) =>
      LeaseProbeModel.layer(
        Layer.mergeAll(
          LeaseProbePolicy.toLayer(
            Effect.succeed(({ event }) =>
              Effect.sync(() => {
                policySeen.push(event.seq);
              }),
            ),
          ),
          LeaseProbeProjection.toLayer(
            Effect.succeed((batch) =>
              Effect.sync(() => {
                for (const item of batch) {
                  projectionSeen.push(item.event.seq);
                }
              }),
            ),
            { batch: { size: 1 } },
          ),
        ),
      ).pipe(
        Layer.provide(PostgresDomainPlatformLayer),
        Layer.provide(WriterFenceOpen),
        Layer.provide(sqlLayer),
      );

    const probeSummary = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(makeProbeLayer(probeSql.layer));
          return yield* Effect.gen(function* () {
            const probes = yield* LeaseProbe;
            yield* probes.send(new BumpProbe({ probeId: "p_count", seq: 1 }));
            const warmed = yield* waitUntil(() =>
              Effect.sync(
                () =>
                  policySeen.includes(1) &&
                  projectionSeen.includes(1) &&
                  !hasPendingCallbacks(probeRows),
              ),
            );
            expect(warmed).toBe(true);

            const mutationsBefore = probeSql.mutations.length;
            yield* probes.send(new BumpProbe({ probeId: "p_count", seq: 2 }));
            const settled = yield* waitUntil(() =>
              Effect.sync(
                () =>
                  policySeen.includes(2) &&
                  projectionSeen.includes(2) &&
                  !hasPendingCallbacks(probeRows),
              ),
            );
            expect(settled).toBe(true);

            return summarizeMutations(probeSql.mutations.slice(mutationsBefore));
          }).pipe(Effect.provide(context));
        }),
      ),
    );

    expect(scheduleSummary.alarmStatements).toBe(0);
    expect(scheduleSummary.outboxLeaseStatements).toBe(0);
    expect(scheduleSummary.inboxLeaseStatements).toBe(0);
    expect(scheduleSummary.drainLeaseStatements).toBe(0);
    expect(scheduleSummary.ephemeralOnlyStatements).toBe(0);
    expect(probeSummary.alarmStatements).toBe(0);
    expect(probeSummary.outboxLeaseStatements).toBe(0);
    expect(probeSummary.inboxLeaseStatements).toBe(0);
    expect(probeSummary.drainLeaseStatements).toBe(0);
    expect(probeSummary.ephemeralOnlyStatements).toBe(0);

    for (const store of [pealRows, probeRows]) {
      for (const kv of store.values()) {
        for (const key of EPHEMERAL_AND_ALARM_KEYS) {
          expect(kv.has(key)).toBe(false);
        }
      }
    }

    // Part 3: Pre-upgrade cold restart self-cleans legacy `~alarm` ONCE and ignores leftover lease rows.
    const legacyRows: DomainRowStore = new Map();
    const firstEntered = Deferred.makeUnsafe<void>();
    const legacyBoot1Layer = LeaseProbeModel.layer(
      Layer.mergeAll(
        LeaseProbePolicy.toLayer(
          Effect.succeed(() =>
            Deferred.succeed(firstEntered, undefined).pipe(Effect.andThen(Effect.never)),
          ),
        ),
        LeaseProbeProjection.toLayer(
          Effect.succeed(() => Effect.void),
          { batch: { size: 1 } },
        ),
      ),
    ).pipe(
      Layer.provide(PostgresDomainPlatformLayer),
      Layer.provide(WriterFenceOpen),
      Layer.provide(makeDomainSqlLayer(legacyRows).layer),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(legacyBoot1Layer);
          yield* Effect.gen(function* () {
            const probes = yield* LeaseProbe;
            yield* probes.send(new BumpProbe({ probeId: "p_legacy", seq: 10 }));
            yield* Deferred.await(firstEntered);
          }).pipe(Effect.provide(context));
        }),
      ),
    );

    // Inject pre-upgrade legacy `~alarm` + future `inbox-lease` / `outbox-lease` rows into Postgres.
    const policyObjectName = globalThis.Array.from(legacyRows.keys()).find((name) =>
      name.includes("LeaseProbePolicy"),
    );
    expect(policyObjectName).toBeDefined();
    const policyKv = ensureObjectRows(legacyRows, policyObjectName ?? "");
    const overdueAt = Date.now() - 1_000;
    const futureLeaseAt = Date.now() + 60_000;
    policyKv.set("~alarm", { at: overdueAt, value: String(overdueAt) });
    policyKv.set("inbox-lease", { at: Date.now(), value: String(futureLeaseAt) });
    const aggObjectName = globalThis.Array.from(legacyRows.keys()).find((name) =>
      name.includes("LeaseProbeAggregate"),
    );
    expect(aggObjectName).toBeDefined();
    ensureObjectRows(legacyRows, aggObjectName ?? "").set("outbox-lease", {
      at: Date.now(),
      value: String(futureLeaseAt),
    });

    const recoveredSeqs: number[] = [];
    const legacyBoot2Sql = makeDomainSqlLayer(legacyRows);
    const legacyBoot2Layer = LeaseProbeModel.layer(
      Layer.mergeAll(
        LeaseProbePolicy.toLayer(
          Effect.succeed(({ event }) =>
            Effect.sync(() => {
              recoveredSeqs.push(event.seq);
            }),
          ),
        ),
        LeaseProbeProjection.toLayer(
          Effect.succeed(() => Effect.void),
          { batch: { size: 1 } },
        ),
      ),
    ).pipe(
      Layer.provide(PostgresDomainPlatformLayer),
      Layer.provide(WriterFenceOpen),
      Layer.provide(legacyBoot2Sql.layer),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(legacyBoot2Layer);
          yield* Effect.gen(function* () {
            // Must recover immediately (ignoring leftover 60s inbox-lease in Postgres) and clean ~alarm once.
            const recovered = yield* waitUntil(
              () => Effect.sync(() => recoveredSeqs.includes(10) && !policyKv.has("~alarm")),
              5_000,
            );
            expect(recovered).toBe(true);
            expect(policyKv.has("~alarm")).toBe(false);

            const alarmDeletesAfterCleanup = legacyBoot2Sql.mutations.filter(
              (mutation) => mutation.kind === "delete" && mutation.keys.includes("~alarm"),
            ).length;
            expect(alarmDeletesAfterCleanup).toBe(1);

            // Second wake-up in steady state emits 0 further ~alarm deletes.
            const probes = yield* LeaseProbe;
            yield* probes.send(new BumpProbe({ probeId: "p_legacy", seq: 11 }));
            const secondRecovered = yield* waitUntil(() =>
              Effect.sync(() => recoveredSeqs.includes(11) && !hasPendingCallbacks(legacyRows)),
            );
            expect(secondRecovered).toBe(true);

            const alarmDeletesSteadyState = legacyBoot2Sql.mutations.filter(
              (mutation) => mutation.kind === "delete" && mutation.keys.includes("~alarm"),
            ).length;
            expect(alarmDeletesSteadyState).toBe(1);
          }).pipe(Effect.provide(context));
        }),
      ),
    );
  });

  it("D11: drain lease blocks concurrent drains, survives unrelated flush error (forgetAll), and releases cleanly during DB outage when loaded=false", async () => {
    class LockBumped extends Domain.Event("LockBumped", {
      probeId: Schema.String,
      seq: Schema.Int,
    }) {}
    class BumpLock extends Domain.Command("BumpLock", {
      events: [LockBumped],
      input: { probeId: Schema.String, seq: Schema.Int },
    }) {}
    class LockProbe extends Domain.Aggregate("LockProbe", {
      commands: [BumpLock],
      decide: {
        BumpLock: (_, { probeId, seq }) => [new LockBumped({ probeId, seq })],
      },
      evolve: {
        LockBumped: (state, { seq }) => state + seq,
      },
      id: Schema.String,
      initial: 0,
      keyOf: ({ probeId }) => probeId,
      state: Schema.Int,
    }) {}
    class LockPolicy extends Domain.Policy("LockPolicy", {
      from: [LockProbe],
      on: [LockBumped],
    }) {}
    class LockModel extends Domain.Model("LockModel", {
      aggregates: [LockProbe],
      policies: [LockPolicy],
    }) {}

    const rows: DomainRowStore = new Map();
    let failNextPolicyInboxInsert = false;
    let policyInboxSuccessInserts = 0;
    let dbDown = false;
    const firstHandlerStarted = Deferred.makeUnsafe<void>();
    const releaseFirstHandler = Deferred.makeUnsafe<void>();
    let activeHandlers = 0;
    let maxConcurrentHandlers = 0;
    const handledSeqs: number[] = [];

    const sqlFake = makeDomainSqlLayer(rows, {
      isDown: () => dbDown,
      onAfterInsert: (inserted) =>
        Effect.gen(function* () {
          const hitPolicyInbox = inserted.some(
            (row) => row.object.includes("LockPolicy") && row.key.startsWith("inbox:"),
          );
          if (!hitPolicyInbox) {
            return;
          }
          if (failNextPolicyInboxInsert) {
            failNextPolicyInboxInsert = false;
            return yield* makeSqlConnectionError("Simulated policy inbox flush disconnect");
          }
          policyInboxSuccessInserts += 1;
        }),
    });

    const layer = LockModel.layer(
      LockPolicy.toLayer(
        Effect.succeed(({ event }) =>
          Effect.acquireUseRelease(
            Effect.sync(() => {
              activeHandlers += 1;
              maxConcurrentHandlers = Math.max(maxConcurrentHandlers, activeHandlers);
            }),
            () =>
              Effect.gen(function* () {
                if (event.seq === 1) {
                  yield* Deferred.succeed(firstHandlerStarted, undefined);
                  yield* Deferred.await(releaseFirstHandler);
                }
                handledSeqs.push(event.seq);
              }),
            () =>
              Effect.sync(() => {
                activeHandlers -= 1;
              }),
          ),
        ),
      ),
    ).pipe(
      Layer.provide(PostgresDomainPlatformLayer),
      Layer.provide(WriterFenceOpen),
      Layer.provide(sqlFake.layer),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(layer);
          yield* Effect.gen(function* () {
            const probes = yield* LockProbe;

            // 1. Start handler #1 so `inbox-lease` is held in `ephemeral`.
            yield* probes.send(new BumpLock({ probeId: "p_lock", seq: 1 }));
            yield* Deferred.await(firstHandlerStarted);

            // 2. Trigger an unrelated flush error on LockPolicy -> sets `loaded = false; forgetAll();`.
            failNextPolicyInboxInsert = true;
            yield* probes.send(new BumpLock({ probeId: "p_lock", seq: 2 }));
            const flushFailed = yield* waitUntil(() =>
              Effect.sync(() => !failNextPolicyInboxInsert),
            );
            expect(flushFailed).toBe(true);

            // 3. Stage another event cleanly -> outbox retries seq=2 and delivers seq=3,
            //    scheduling a new `domain:inbox` drain while handler #1 is still suspended.
            const insertsBeforeRetry = policyInboxSuccessInserts;
            yield* probes.send(new BumpLock({ probeId: "p_lock", seq: 3 }));
            const retried = yield* waitUntil(
              () => Effect.sync(() => policyInboxSuccessInserts > insertsBeforeRetry),
              6_000,
            );
            expect(retried).toBe(true);
            yield* Effect.sleep(Duration.millis(200));

            // Lease MUST have survived `forgetAll()`, blocking any concurrent drain!
            expect(maxConcurrentHandlers).toBe(1);
            expect(handledSeqs).toEqual([]);

            // 4. Force `loaded = false` again via another flush failure, then simulate a total DB outage
            //    BEFORE releasing handler #1 so `Effect.ensuring(storage.delete("inbox-lease"))` runs
            //    with `loaded === false` while Postgres is unreachable.
            failNextPolicyInboxInsert = true;
            yield* probes.send(new BumpLock({ probeId: "p_lock", seq: 4 }));
            const secondFlushFailed = yield* waitUntil(() =>
              Effect.sync(() => !failNextPolicyInboxInsert),
            );
            expect(secondFlushFailed).toBe(true);

            dbDown = true;
            yield* Deferred.succeed(releaseFirstHandler, undefined);
            yield* Effect.sleep(Duration.millis(150));

            // 5. Restore Postgres: because `del("inbox-lease")` bypassed `ensureLoaded` and cleared
            //    the ephemeral lease during the outage, remaining events drain promptly (NOT stalled 60s!).
            dbDown = false;
            const allDrained = yield* waitUntil(
              () =>
                Effect.sync(
                  () =>
                    handledSeqs.includes(1) &&
                    handledSeqs.includes(2) &&
                    handledSeqs.includes(3) &&
                    handledSeqs.includes(4),
                ),
              10_000,
            );
            expect(allDrained).toBe(true);
            expect(maxConcurrentHandlers).toBe(1);

            const leaseOrAlarmSql = sqlFake.mutations.filter((mutation) =>
              mutation.keys.some(
                (key) => key === "~alarm" || key === "outbox-lease" || key === "inbox-lease",
              ),
            );
            expect(leaseOrAlarmSql).toHaveLength(0);
          }).pipe(Effect.provide(context));
        }),
      ),
    );
  }, 20_000);

  it("D12: mixed-tx rollback leaves ephemeral untouched and workspace disposal clears ephemeral leases and armed alarms", async () => {
    // Part 1: Projection mixed transaction (`drain-lease` + durable `meta`) rolls back cleanly on SQL error.
    class ProjBumped extends Domain.Event("ProjBumped", {
      probeId: Schema.String,
      seq: Schema.Int,
    }) {}
    class BumpProj extends Domain.Command("BumpProj", {
      events: [ProjBumped],
      input: { probeId: Schema.String, seq: Schema.Int },
    }) {}
    class ProjProbe extends Domain.Aggregate("ProjProbe", {
      commands: [BumpProj],
      decide: {
        BumpProj: (_, { probeId, seq }) => [new ProjBumped({ probeId, seq })],
      },
      evolve: {
        ProjBumped: (state, { seq }) => state + seq,
      },
      id: Schema.String,
      initial: 0,
      keyOf: ({ probeId }) => probeId,
      state: Schema.Int,
    }) {}
    class ProjSink extends Domain.Projection("ProjSink", {
      from: [ProjProbe],
      key: ProjProbe,
      on: [ProjBumped],
    }) {}
    class ProjModel extends Domain.Model("ProjModel", {
      aggregates: [ProjProbe],
      projections: [ProjSink],
    }) {}

    const projRows: DomainRowStore = new Map();
    let projObjectName = "";
    let failFirstMetaCommit = true;
    let dbDown = false;
    const metaCommitRejected = Deferred.makeUnsafe<void>();
    const projectedSeqs: number[] = [];

    const projSql = makeDomainSqlLayer(projRows, {
      isDown: () => dbDown,
      onBeforeInsert: (entries) =>
        Effect.gen(function* () {
          const metaEntry = entries.find(
            (entry) => entry.object.includes("ProjSink") && entry.key === "meta",
          );
          if (metaEntry !== undefined && failFirstMetaCommit) {
            projObjectName = metaEntry.object;
            // The first `meta` insert is intake (`accepted: 1`); fail the mixed drain commit (`processed: 1`),
            // which writes `meta` together with `ckpt:`!
            const isDrainCommit = entries.some((entry) => entry.key.startsWith("ckpt:"));
            if (!isDrainCommit) {
              return;
            }
            failFirstMetaCommit = false;
            dbDown = true;
            yield* Deferred.succeed(metaCommitRejected, undefined);
            return yield* makeSqlConnectionError("Simulated rolled-back mixed projection tx");
          }
        }),
    });

    const projLayer = ProjModel.layer(
      ProjSink.toLayer(
        Effect.succeed((batch) =>
          Effect.sync(() => {
            for (const item of batch) {
              projectedSeqs.push(item.event.seq);
            }
          }),
        ),
        { batch: { size: 1 } },
      ),
    ).pipe(
      Layer.provide(PostgresDomainPlatformLayer),
      Layer.provide(WriterFenceOpen),
      Layer.provide(projSql.layer),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(projLayer);
          yield* Effect.gen(function* () {
            const probes = yield* ProjProbe;
            yield* probes.send(new BumpProj({ probeId: "p_proj", seq: 1 }));
            yield* Deferred.await(metaCommitRejected);

            // Give the projection's post-failure `storage.delete("drain-lease")` time to run while dbDown=true.
            yield* Effect.sleep(Duration.millis(150));
            // Mixed tx rolled back before commit: `meta` must still show processed=0 (never advanced).
            const metaAfterRollback = projRows.get(projObjectName)?.get("meta")?.value ?? "";
            expect(metaAfterRollback).not.toContain('"processed":1');

            // Recover Postgres and push seq=2 so projection immediately re-drains seq=1 and seq=2 without a 60s lease stall.
            dbDown = false;
            yield* probes.send(new BumpProj({ probeId: "p_proj", seq: 2 }));
            const recovered = yield* waitUntil(
              () =>
                Effect.sync(() => {
                  const metaRaw = projRows.get(projObjectName)?.get("meta")?.value ?? "";
                  return metaRaw.includes('"processed":2') && projectedSeqs.includes(2);
                }),
              8_000,
            );
            expect(recovered).toBe(true);

            const leaseOrAlarmSql = projSql.mutations.filter((mutation) =>
              mutation.keys.some(
                (key) => key === "~alarm" || key === "outbox-lease" || key === "drain-lease",
              ),
            );
            expect(leaseOrAlarmSql).toHaveLength(0);
          }).pipe(Effect.provide(context));
        }),
      ),
    );

    // Part 2: `invalidatePostgresObjectCacheForWorkspace` -> `dispose()` clears ephemeral leases & armed alarms.
    const pealRows: DomainRowStore = new Map();
    const pealSql = makeDomainSqlLayer(pealRows);
    const firstDispatchStarted = Deferred.makeUnsafe<void>();
    const releaseFirstDispatch = Deferred.makeUnsafe<void>();
    const dispatchedPostIds: string[] = [];

    const controlledDispatcher = PublishDispatcher.toLayer(
      Effect.succeed({
        cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
        emitWebhook: () => Effect.succeed({ queued: true }),
        emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
        enqueueLiveVerification: () => Effect.succeed({ queued: true }),
        enqueueScheduledPublish: (input) =>
          Effect.gen(function* () {
            if (input.postId === "post_disp_1") {
              yield* Deferred.succeed(firstDispatchStarted, undefined);
              yield* Deferred.await(releaseFirstDispatch);
            }
            dispatchedPostIds.push(input.postId);

            return { queued: true };
          }),
      }),
    );

    const pealLayer = buildPostgresRuntimeLayer(pealSql.layer, controlledDispatcher);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(pealLayer);
          yield* Effect.gen(function* () {
            yield* seedWorkspaceAndPost("post_disp_1");
            const peal = yield* PealApi.Client;

            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_disp_1"),
                scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );
            yield* Deferred.await(firstDispatchStarted);

            // Dispose all cached instances for TEST_WS while PostDispatchPolicy holds `inbox-lease`.
            yield* invalidatePostgresObjectCacheForWorkspace(TEST_WS);
            yield* Deferred.succeed(releaseFirstDispatch, undefined);

            // A fresh post scheduled on TEST_WS hydrates a clean instance and dispatches immediately
            // without being blocked by the disposed instance's ephemeral lease or armed alarm.
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "idem_post_disp_2",
                parts: [{ mediaIds: [], text: "Post after disposal" }],
                postId: PostId.make("post_disp_2"),
                targets: [
                  {
                    platform: "bluesky",
                    socialAccountId: TEST_SOCIAL,
                    targetId: PostTargetId.make("tgt_post_disp_2"),
                  },
                ],
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: PostId.make("post_disp_2"),
                scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: TEST_WS,
              }),
              OWNER_HEADERS,
            );

            const secondDispatched = yield* waitUntil(
              () => Effect.sync(() => dispatchedPostIds.includes("post_disp_2")),
              5_000,
            );
            expect(secondDispatched).toBe(true);

            const leaseOrAlarmSql = pealSql.mutations.filter((mutation) =>
              mutation.keys.some(
                (key) => key === "~alarm" || key === "outbox-lease" || key === "inbox-lease",
              ),
            );
            expect(leaseOrAlarmSql).toHaveLength(0);
          }).pipe(Effect.provide(context));
        }),
      ),
    );
  }, 20_000);
});
