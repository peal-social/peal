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
import { ObjectState } from "alchemy/Workers/ObjectHost";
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
  makePostgresDomainHost,
  MaxCachedLength,
  prunePostgresDomainRetentionOnce,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import {
  DEVELOPER_LOG_RETENTION_MS,
  runScheduledJobRetentionOnce,
} from "../src/workers/WorkerSupervisor.ts";

interface StoredDomainRow {
  at: number | null;
  value: string;
}

type DomainRowStore = Map<string, Map<string, StoredDomainRow>>;
type FakeSqlRow = Readonly<Record<string, boolean | number | string | null>>;
type FakeSqlParams = ReadonlyArray<unknown> | undefined;

const isString = Schema.is(Schema.String);
const isFiniteNumber = Schema.is(Schema.Finite);

const readParamString = (params: FakeSqlParams, index: number): string => {
  const value = params?.[index];

  return isString(value) ? value : "";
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

const KEY_CONDITION = /key (>=|<|>|=) \$(\d+)|starts_with\(key, \$(\d+)\)|"key" IN \(([^)]*)\)/gu;

/** Whether `key` passes the conditions a statement of the domain runtime puts on it. */
const matchesKeyConditions = (sqlText: string, params: FakeSqlParams, key: string): boolean => {
  const param = (position: string | undefined): string =>
    readParamString(params, Number(position) - 1);
  const holds = (text: string): boolean =>
    [...text.matchAll(KEY_CONDITION)].every(([, operator, bound, prefix, list]) => {
      if (list !== undefined) {
        return list.split(",").some((item) => param(item.trim().slice(1)) === key);
      }
      if (prefix !== undefined) {
        return key.startsWith(param(prefix));
      }
      if (operator === "=") {
        return key === param(bound);
      }
      if (operator === ">=") {
        return key >= param(bound);
      }

      return operator === "<" ? key < param(bound) : key > param(bound);
    });
  const excluded = sqlText.split("AND NOT (")[1];

  return excluded === undefined
    ? holds(sqlText)
    : excluded.split(" OR ").every((range) => !holds(range));
};

const makeDomainSqlLayer = (
  rows: DomainRowStore,
  hooks?: {
    readonly isDown?: (sqlText: string) => boolean;
    readonly onAfterInsert?: (
      inserted: readonly { readonly key: string; readonly object: string }[],
    ) => Effect.Effect<void, SqlError.SqlError>;
  },
) => {
  const executedSql: string[] = [];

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

        return Array.from(matched, (object) => ({ object }));
      }

      if (
        /^SELECT key(?:, value)? FROM alchemy_domain_objects WHERE \(?object =/u.test(normalized)
      ) {
        const kv = rows.get(readParamString(params, 0)) ?? new Map<string, StoredDomainRow>();

        return Array.from(kv.entries())
          .filter(([key]) => matchesKeyConditions(normalized, params, key))
          .toSorted(([left], [right]) => compareStringsAsc(left, right))
          .map(([key, row]) => ({ key, value: row.value }));
      }

      if (upper.startsWith("INSERT INTO ALCHEMY_DOMAIN_OBJECTS")) {
        const inserted: Array<{ readonly key: string; readonly object: string }> = [];
        const rawParams = params ?? [];
        for (let idx = 0; idx + 3 < rawParams.length; idx += 4) {
          const at = readParamNumber(rawParams, idx);
          const key = readParamString(rawParams, idx + 1);
          const objectName = readParamString(rawParams, idx + 2);
          const value = readParamString(rawParams, idx + 3);
          ensureObjectRows(rows, objectName).set(key, { at, value });
          inserted.push({ key, object: objectName });
        }

        if (hooks?.onAfterInsert !== undefined && inserted.length > 0) {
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
        const deleted: Array<{ readonly key: string; readonly object: string }> = [];

        const ofObjects = /AND object ~ '([^']+)'/u.exec(normalized)?.[1];

        for (const [objectName, kv] of rows) {
          if (ofObjects !== undefined && !new RegExp(ofObjects, "u").test(objectName)) {
            continue;
          }
          for (const [key, row] of Array.from(kv.entries())) {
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
        const kv = rows.get(objectName);
        if (kv !== undefined && params !== undefined) {
          for (let idx = 1; idx < params.length; idx += 1) {
            kv.delete(readParamString(params, idx));
          }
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
          const ctx = yield* Layer.build(run1Layer);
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
          }).pipe(Effect.provide(ctx));
        }),
      ),
    );

    // Confirm at least one object has stranded cb: rows without a ~alarm row after crash/shutdown.
    let strandedObjectsWithoutAlarm = 0;
    for (const kv of rows.values()) {
      const hasCb = Array.from(kv.keys()).some((key) => key.startsWith("cb:"));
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
          const ctx = yield* Layer.build(run2Layer);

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
          }).pipe(Effect.provide(ctx));
        }),
      ),
    );

    expect(
      dispatches.some(
        (item) => item.kind === "enqueueScheduledPublish" && item.postId === "post_d1",
      ),
    ).toBe(true);
  });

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
  });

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
  });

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
  });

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
          const ctx = yield* Layer.build(layer);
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
          }).pipe(Effect.provide(ctx));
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
      const loads = () => fake.executedSql.filter((text) => text.includes("AND NOT (")).length;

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
          const ctx = yield* Layer.build(layer);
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
          }).pipe(Effect.provide(ctx));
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

          return yield* prunePostgresDomainRetentionOnce(sql);
        }).pipe(Effect.provide(sqlFake.layer));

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

          const summary = yield* runScheduledJobRetentionOnce();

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
        const opStoreLayer = OperationalStorePostgres.pipe(Layer.provide(sqlLayer));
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
        expect(executedQueries.some((q) => q.includes("DELETE FROM peal_developer_logs"))).toBe(
          true,
        );
        expect(executedQueries.some((q) => q.includes("DELETE FROM peal_oauth_states"))).toBe(true);
        expect(
          executedQueries.some((q) => q.includes("DELETE FROM peal_publish_fingerprints")),
        ).toBe(true);
        expect(executedQueries.some((q) => q.includes("DELETE FROM peal_idempotency_keys"))).toBe(
          true,
        );
        expect(executedQueries.some((q) => q.includes("DELETE FROM peal_connect_sessions"))).toBe(
          true,
        );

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

        const afterReplay = yield* platformStore.getWebhookDlqEntry(
          "ws_dlq",
          "ep_1",
          "whd_requeue_1",
        );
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

        const afterRequarantine = yield* platformStore.getWebhookDlqEntry(
          "ws_dlq",
          "ep_1",
          "whd_requeue_1",
        );
        expect(Option.isSome(afterRequarantine)).toBe(true);
        if (Option.isSome(afterRequarantine)) {
          expect(afterRequarantine.value.replayedAt).toBeNull();
          expect(afterRequarantine.value.attempts).toBe(4);
          expect(afterRequarantine.value.lastStatusCode).toBe(502);
        }
        expect(
          executedQueries.some(
            (q) => q.includes("INSERT INTO peal_webhook_dlq") && q.includes("replayed_at = NULL"),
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
        expect(statements.some((q) => q.includes("pg_advisory_unlock("))).toBe(true);
        expect(statements.filter((q) => q.includes("pg_advisory_unlock_all()"))).toHaveLength(2);
        expect(statements.some((q) => q.includes("pg_terminate_backend(pg_backend_pid())"))).toBe(
          true,
        );
      }),
  );

  it("D10: coalesces queued WorkspacePostsView deliveries into fewer snapshot commits without losing events", async () => {
    const rows: DomainRowStore = new Map();
    const postsViewObject = `Peal.WorkspacePostsView/${TEST_WS}`;
    let counting = false;
    let snapshotWrites = 0;
    const firstWriteEntered = Deferred.makeUnsafe<void>();
    const releaseFirstWrite = Deferred.makeUnsafe<void>();

    const fake = makeDomainSqlLayer(rows, {
      onAfterInsert: (inserted) =>
        Effect.gen(function* () {
          if (
            !counting ||
            !inserted.some((entry) => entry.object === postsViewObject && entry.key === "snapshot")
          ) {
            return;
          }
          snapshotWrites += 1;
          if (snapshotWrites === 1) {
            yield* Deferred.succeed(firstWriteEntered, undefined);
            yield* Deferred.await(releaseFirstWrite);
          }
        }),
    });

    const layer = buildPostgresRuntimeLayer(fake.layer, makePublishDispatcherMemory().layer);
    const postIds = Array.from({ length: 10 }, (_, index) => `post_d10_${String(index)}`);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const ctx = yield* Layer.build(layer);
          yield* Effect.gen(function* () {
            yield* seedWorkspaceAndPost(postIds[0] ?? "post_d10_0");
            const peal = yield* PealApi.Client;
            yield* Effect.forEach(
              postIds.slice(1),
              (postId) =>
                peal.CreatePost(
                  new CreatePost({
                    idempotencyKey: `idem_${postId}`,
                    parts: [{ mediaIds: [], text: `Synthetic post ${postId}` }],
                    postId: PostId.make(postId),
                    targets: [
                      {
                        platform: "linkedin",
                        socialAccountId: SocialAccountId.make("sa_li_1"),
                        targetId: PostTargetId.make(`tgt_${postId}`),
                      },
                    ],
                    workspaceId: TEST_WS,
                  }),
                  OWNER_HEADERS,
                ),
              { concurrency: 4, discard: true },
            );

            yield* waitUntil(() =>
              peal.WorkspacePosts.get(TEST_WS, OWNER_HEADERS).pipe(
                Effect.orDie,
                Effect.map((view) => postIds.every((id) => view?.posts[id] !== undefined)),
              ),
            );

            counting = true;
            const scheduleAll = yield* Effect.forkChild(
              Effect.forEach(
                postIds,
                (postId, index) =>
                  peal.SchedulePost(
                    new SchedulePost({
                      postId: PostId.make(postId),
                      scheduledAt: DateTime.makeUnsafe(Date.UTC(2027, 4, index + 1, 10, 0, 0)),
                      timeZone: TimeZone.make("UTC"),
                      workspaceId: TEST_WS,
                    }),
                    OWNER_HEADERS,
                  ),
                { concurrency: "unbounded", discard: true },
              ),
            );

            yield* Deferred.await(firstWriteEntered);
            yield* Fiber.join(scheduleAll);
            // Allow queued outbox fibers to reach the view lane before releasing the first commit.
            yield* Effect.sleep(Duration.millis(50));
            yield* Deferred.succeed(releaseFirstWrite, undefined);

            yield* waitUntil(() =>
              peal.WorkspacePosts.get(TEST_WS, OWNER_HEADERS).pipe(
                Effect.orDie,
                Effect.map((view) =>
                  postIds.every((id) => view?.posts[id]?.status === "scheduled"),
                ),
              ),
            );

            const viewRows = rows.get(postsViewObject);
            expect(viewRows?.get("in-seq")?.value).toBe("20");
            for (let seq = 1; seq <= 20; seq += 1) {
              expect(viewRows?.has(`in:${String(seq).padStart(12, "0")}`)).toBe(true);
            }
            // Without coalescing, 10 SchedulePost deliveries perform 10 snapshot writes.
            expect(snapshotWrites).toBeLessThan(10);
          }).pipe(Effect.provide(ctx));
        }),
      ),
    );
  });

  it("D11: reuses parsed snapshot inside a transaction and invalidates across put, delete, and rollback", async () => {
    class RollbackTxError extends Schema.TaggedError<
      RollbackTxError,
      { readonly brand: unique symbol }
    >()("RollbackTxError", { reason: Schema.String }) {}

    const rows: DomainRowStore = new Map();
    const fake = makeDomainSqlLayer(rows);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = yield* makePostgresDomainHost.pipe(Effect.provide(fake.layer));
          const ns = yield* host.declare(
            { id: {}, legacyData: false, modelName: "TestModel", sagas: [] },
            "SnapshotView",
            Effect.gen(function* () {
              const { storage } = yield* ObjectState;

              return {
                verify: () =>
                  Effect.gen(function* () {
                    yield* storage.put("snapshot", { v: 1 });

                    // Outside a transaction, reads never share a cached object across callers.
                    const outsideA = yield* storage.get<{ readonly v: number }>("snapshot");
                    const outsideB = yield* storage.get<{ readonly v: number }>("snapshot");
                    expect(outsideA).toEqual({ v: 1 });
                    expect(outsideB).toEqual({ v: 1 });
                    expect(outsideA).not.toBe(outsideB);

                    // Inside a transaction: reuse when unchanged, invalidate on put, nested rollback, and delete.
                    yield* storage.transaction(
                      Effect.gen(function* () {
                        const first = yield* storage.get<{ readonly v: number }>("snapshot");
                        const second = yield* storage.get<{ readonly v: number }>("snapshot");
                        expect(first).toEqual({ v: 1 });
                        expect(second).toBe(first);

                        yield* storage.put("snapshot", { v: 2 });
                        const afterPut1 = yield* storage.get<{ readonly v: number }>("snapshot");
                        const afterPut2 = yield* storage.get<{ readonly v: number }>("snapshot");
                        expect(afterPut1).toEqual({ v: 2 });
                        expect(afterPut1).not.toBe(first);
                        expect(afterPut2).toBe(afterPut1);

                        const nestedRollback = yield* Effect.exit(
                          storage.transaction(
                            Effect.gen(function* () {
                              yield* storage.put("snapshot", { v: 99 });
                              const nestedRead = yield* storage.get<{ readonly v: number }>(
                                "snapshot",
                              );
                              expect(nestedRead).toEqual({ v: 99 });

                              return yield* new RollbackTxError({ reason: "nested" });
                            }),
                          ),
                        );
                        expect(Exit.isFailure(nestedRollback)).toBe(true);

                        const afterNestedRollback = yield* storage.get<{ readonly v: number }>(
                          "snapshot",
                        );
                        expect(afterNestedRollback).toEqual({ v: 2 });
                        expect(afterNestedRollback).toBe(afterPut1);

                        yield* storage.delete("snapshot");
                        const afterDelete = yield* storage.get<{ readonly v: number }>("snapshot");
                        expect(afterDelete).toBeUndefined();
                      }),
                    );

                    const afterCommitDelete = yield* storage.get("snapshot");
                    expect(afterCommitDelete).toBeUndefined();

                    // Outer transaction rollback must leave committed snapshot intact and clear tx cache.
                    yield* storage.put("snapshot", { v: 10 });
                    const outerRollback = yield* Effect.exit(
                      storage.transaction(
                        Effect.gen(function* () {
                          const loaded = yield* storage.get<{ readonly v: number }>("snapshot");
                          expect(loaded).toEqual({ v: 10 });
                          yield* storage.put("snapshot", { v: 77 });
                          const stagedRead = yield* storage.get("snapshot");
                          expect(stagedRead).toEqual({ v: 77 });

                          return yield* new RollbackTxError({ reason: "outer" });
                        }),
                      ),
                    );
                    expect(Exit.isFailure(outerRollback)).toBe(true);
                    const afterOuterRollback = yield* storage.get("snapshot");
                    expect(afterOuterRollback).toEqual({ v: 10 });

                    return "ok";
                  }),
              };
            }),
          );

          const verify = ns.getByName("ws_snap")["verify"];
          expect(verify).toBeDefined();
          if (verify !== undefined) {
            const outcome = yield* verify();
            expect(outcome).toBe("ok");
          }
        }),
      ),
    );
  });
});
