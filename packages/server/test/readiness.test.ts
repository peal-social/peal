import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthServiceLive, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive, REQUIRED_AUTH_TABLES } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStorePostgres,
  REQUIRED_OPERATIONAL_RELATIONS,
} from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes, PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  DEFAULT_READINESS_TIMEOUT,
  PealRuntimePostgres,
  handleReadinessCheck,
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import {
  REQUIRED_DOMAIN_RELATIONS,
  makePostgresSqlLayer,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const ALL_REQUIRED_RELATIONS: readonly string[] = [
  ...REQUIRED_OPERATIONAL_RELATIONS,
  ...REQUIRED_AUTH_TABLES,
  ...REQUIRED_DOMAIN_RELATIONS,
];

const CheckStateSchema = Schema.Literals(["ok", "error"]);

const ReadinessResponseSchema = Schema.Struct({
  checks: Schema.Struct({
    database: CheckStateSchema,
    schema: CheckStateSchema,
    schemas: Schema.Struct({
      auth: CheckStateSchema,
      domain: CheckStateSchema,
      operational: CheckStateSchema,
    }),
  }),
  mode: Schema.Literals(["memory", "postgres"]),
  ok: Schema.Boolean,
  posthogSessionId: Schema.optional(Schema.String),
  timestampMs: Schema.Finite,
});

const HealthResponseSchema = Schema.Struct({
  models: Schema.Array(Schema.String),
  ok: Schema.Literal(true),
  posthogSessionId: Schema.optional(Schema.String),
  timestampMs: Schema.Finite,
});

const makeSqlConnectionError = (message: string) =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({
      cause: new Error(message),
      message,
    }),
  });

const makeFakeSqlClient = (
  onExecute: (
    query: string,
  ) => Effect.Effect<readonly Readonly<Record<string, number | string>>[], SqlError.SqlError>,
): Effect.Effect<SqlClient.SqlClient> => {
  const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
  const connection: Connection = {
    execute: (query) => onExecute(query),
    executeRaw: (query) => onExecute(query),
    executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported in fake SQL")),
    executeUnprepared: (query) => onExecute(query),
    executeValues: () => unsupported,
    executeValuesUnprepared: () => unsupported,
  };

  return SqlClient.make({
    acquirer: Effect.succeed(connection),
    compiler: PgClient.makeCompiler(),
    driver: "pg",
    spanAttributes: [],
  }).pipe(Effect.provide(Reactivity.layer));
};

const makeHttpLayer = (options?: {
  readonly databaseUrl?: Option.Option<Redacted.Redacted<string>>;
  readonly sqlLayer?: Layer.Layer<SqlClient.SqlClient>;
}) => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      databaseUrl: options?.databaseUrl ?? Option.none(),
    }),
    ...(options?.sqlLayer !== undefined ? [options.sqlLayer] : []),
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(infra));

  const runtimeWithAuth = Layer.mergeAll(
    infra,
    externals,
    runtime.layer.pipe(Layer.provide(externals)),
  );

  return PealServerRoutes.pipe(Layer.provide(runtimeWithAuth));
};

const makeCatalogSqlLayer = (relations: readonly string[]) =>
  Layer.effect(
    SqlClient.SqlClient,
    makeFakeSqlClient(() => Effect.succeed(relations.map((name) => ({ name })))),
  );

const makeLogCapture = () => {
  const logs: {
    readonly level: string;
    readonly logSpans: readonly string[];
    readonly message: string;
    readonly reason: unknown;
    readonly status: unknown;
  }[] = [];
  const logger = Logger.make<unknown, void>(({ fiber, logLevel, message }) => {
    const annotations = fiber.getRef(References.CurrentLogAnnotations);
    logs.push({
      level: logLevel,
      logSpans: fiber.getRef(References.CurrentLogSpans).map(([label]) => label),
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
      reason: annotations["reason"],
      status: annotations["http.status"],
    });
  });

  return { layer: Logger.layer([logger], { mergeWithExisting: false }), logs };
};

/** Sends one `/readyz` request with the logger on, and returns the spans and log lines it made. */
const recordReadinessCheck = <E>(sqlLayer: Layer.Layer<SqlClient.SqlClient, E>) =>
  Effect.gen(function* () {
    const spans: Tracer.NativeSpan[] = [];
    const capture = makeLogCapture();
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);

        return span;
      },
    });

    const { dispose, handler } = HttpRouter.toWebHandler(
      makeHttpLayer({
        databaseUrl: Option.some(Redacted.make("postgres://peal:pw@127.0.0.1:5432/peal")),
        sqlLayer: Layer.orDie(sqlLayer),
      }).pipe(
        Layer.provideMerge(Layer.succeed(Tracer.Tracer, tracer)),
        Layer.provideMerge(capture.layer),
      ),
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    // The first request also builds the layers, which has spans and log lines of its own.
    yield* Effect.promise(() => handler(new Request("https://api.peal.example/healthz")));
    spans.length = 0;
    capture.logs.length = 0;

    const response = yield* Effect.promise(() =>
      handler(new Request("https://api.peal.example/readyz")),
    );
    const rawBody = yield* Effect.promise(() => response.json());
    const body = Schema.decodeUnknownSync(ReadinessResponseSchema)(rawBody);

    // The in-memory runtime also works in the background: keep only what this request made.
    const traceId = spans.find((span) => span.kind === "server")?.traceId;

    return {
      body,
      logs: capture.logs.filter((line) => line.logSpans.includes("http.span")),
      spans: spans.filter((span) => span.traceId === traceId),
      status: response.status,
    };
  });

describe("Server liveness (/healthz) and readiness (/readyz) probes", () => {
  it.live("returns HTTP 200 in in-memory mode with no-store caching and trace correlation", () =>
    Effect.gen(function* () {
      const { dispose, handler } = HttpRouter.toWebHandler(makeHttpLayer(), {
        disableLogger: true,
      });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      const healthRes = yield* Effect.promise(() =>
        handler(new Request("https://api.peal.example/healthz")),
      );
      expect(healthRes.status).toBe(200);
      const healthRaw = yield* Effect.promise(() => healthRes.json());
      const healthBody = Schema.decodeUnknownSync(HealthResponseSchema)(healthRaw);
      expect(healthBody.ok).toBe(true);
      expect(healthBody.models.length).toBeGreaterThan(0);

      const readyRes = yield* Effect.promise(() =>
        handler(
          new Request("https://api.peal.example/readyz", {
            headers: { "x-posthog-session-id": "ph_ready_mem_1" },
          }),
        ),
      );
      expect(readyRes.status).toBe(200);
      expect(readyRes.headers.get("cache-control")).toBe("no-store");

      const readyRaw = yield* Effect.promise(() => readyRes.json());
      const readyBody = Schema.decodeUnknownSync(ReadinessResponseSchema)(readyRaw);
      expect(readyBody.ok).toBe(true);
      expect(readyBody.mode).toBe("memory");
      expect(readyBody.checks).toEqual({
        database: "ok",
        schema: "ok",
        schemas: {
          auth: "ok",
          domain: "ok",
          operational: "ok",
        },
      });
      expect(readyBody.posthogSessionId).toBe("ph_ready_mem_1");
    }),
  );

  it.live(
    "fails closed with HTTP 503 on /readyz when DATABASE_URL is set without an active SqlClient while /healthz stays 200",
    () =>
      Effect.gen(function* () {
        const { dispose, handler } = HttpRouter.toWebHandler(
          makeHttpLayer({
            databaseUrl: Option.some(
              Redacted.make("postgres://peal:super_secret_pw@db.internal:5432/peal"),
            ),
          }),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const healthRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/healthz")),
        );
        expect(healthRes.status).toBe(200);

        const readyRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/readyz")),
        );
        expect(readyRes.status).toBe(503);
        expect(readyRes.headers.get("cache-control")).toBe("no-store");

        const rawText = yield* Effect.promise(() => readyRes.text());
        expect(rawText).not.toContain("super_secret_pw");
        expect(rawText).not.toContain("db.internal");

        const readyBody = Schema.decodeUnknownSync(ReadinessResponseSchema)(JSON.parse(rawText));
        expect(readyBody.ok).toBe(false);
        expect(readyBody.mode).toBe("postgres");
        expect(readyBody.checks).toEqual({
          database: "error",
          schema: "error",
          schemas: {
            auth: "error",
            domain: "error",
            operational: "error",
          },
        });
      }),
  );

  it.live(
    "returns HTTP 200 on /readyz in Postgres mode with a single read-only catalog schema query",
    () =>
      Effect.gen(function* () {
        const executedQueriesRef = yield* Ref.make<readonly string[]>([]);
        const sqlLayer = Layer.effect(
          SqlClient.SqlClient,
          makeFakeSqlClient((query) =>
            Effect.gen(function* () {
              yield* Ref.update(executedQueriesRef, (queries) => [...queries, query]);

              return ALL_REQUIRED_RELATIONS.map((name) => ({ name }));
            }),
          ),
        );

        const { dispose, handler } = HttpRouter.toWebHandler(
          makeHttpLayer({
            databaseUrl: Option.some(Redacted.make("postgres://peal:pw@127.0.0.1:5432/peal")),
            sqlLayer,
          }),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const readyRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/readyz")),
        );
        expect(readyRes.status).toBe(200);
        expect(readyRes.headers.get("cache-control")).toBe("no-store");

        const readyRaw = yield* Effect.promise(() => readyRes.json());
        const readyBody = Schema.decodeUnknownSync(ReadinessResponseSchema)(readyRaw);
        expect(readyBody.ok).toBe(true);
        expect(readyBody.mode).toBe("postgres");
        expect(readyBody.checks).toEqual({
          database: "ok",
          schema: "ok",
          schemas: {
            auth: "ok",
            domain: "ok",
            operational: "ok",
          },
        });

        const queries = yield* Ref.get(executedQueriesRef);
        expect(queries.length).toBe(1);
        expect(queries[0]).toContain("pg_catalog.pg_class");
        for (const query of queries) {
          const upper = query.toUpperCase();
          expect(upper).not.toContain("CREATE ");
          expect(upper).not.toContain("ALTER ");
          expect(upper).not.toContain("INSERT ");
          expect(upper).not.toContain("UPDATE ");
          expect(upper).not.toContain("DELETE ");
        }
      }),
  );

  it.live(
    "returns HTTP 503 on /readyz when Postgres fails without leaking secrets or stack traces, while /healthz remains 200",
    () =>
      Effect.gen(function* () {
        const sqlLayer = Layer.effect(
          SqlClient.SqlClient,
          makeFakeSqlClient(() =>
            Effect.fail(
              makeSqlConnectionError(
                "ECONNREFUSED postgres://peal:top_secret_password_99@internal-db.local:5432/peal",
              ),
            ),
          ),
        );

        const { dispose, handler } = HttpRouter.toWebHandler(
          makeHttpLayer({
            databaseUrl: Option.some(
              Redacted.make("postgres://peal:top_secret_password_99@internal-db.local:5432/peal"),
            ),
            sqlLayer,
          }),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const healthRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/healthz")),
        );
        expect(healthRes.status).toBe(200);

        const readyRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/readyz")),
        );
        expect(readyRes.status).toBe(503);
        expect(readyRes.headers.get("cache-control")).toBe("no-store");

        const rawText = yield* Effect.promise(() => readyRes.text());
        expect(rawText).not.toContain("top_secret_password_99");
        expect(rawText).not.toContain("internal-db.local");
        expect(rawText).not.toContain("ECONNREFUSED");
        expect(rawText).not.toContain("stack");

        const readyBody = Schema.decodeUnknownSync(ReadinessResponseSchema)(JSON.parse(rawText));
        expect(readyBody.ok).toBe(false);
        expect(readyBody.mode).toBe("postgres");
        expect(readyBody.checks).toEqual({
          database: "error",
          schema: "error",
          schemas: {
            auth: "error",
            domain: "error",
            operational: "error",
          },
        });
      }),
  );

  it.live(
    "returns HTTP 503 with database=ok and subsystem-specific schema=error when operational, auth, or domain tables are missing",
    () =>
      Effect.gen(function* () {
        const scenarios: readonly {
          readonly expected: {
            readonly auth: "ok" | "error";
            readonly domain: "ok" | "error";
            readonly operational: "ok" | "error";
          };
          readonly omitted: string;
        }[] = [
          {
            expected: { auth: "ok", domain: "ok", operational: "error" },
            omitted: "peal_scheduled_jobs",
          },
          {
            expected: { auth: "error", domain: "ok", operational: "ok" },
            omitted: "oauthClient",
          },
          {
            expected: { auth: "ok", domain: "error", operational: "ok" },
            omitted: "alchemy_domain_objects",
          },
        ];

        for (const scenario of scenarios) {
          const presentRelations = ALL_REQUIRED_RELATIONS.filter(
            (name) => name !== scenario.omitted,
          );
          const sqlLayer = makeCatalogSqlLayer(presentRelations);

          const { dispose, handler } = HttpRouter.toWebHandler(
            makeHttpLayer({
              databaseUrl: Option.some(Redacted.make("postgres://peal:pw@127.0.0.1:5432/peal")),
              sqlLayer,
            }),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const readyRes = yield* Effect.promise(() =>
            handler(new Request("https://api.peal.example/readyz")),
          );
          expect(readyRes.status).toBe(503);

          const rawText = yield* Effect.promise(() => readyRes.text());
          expect(rawText).not.toContain(scenario.omitted);

          const readyBody = Schema.decodeUnknownSync(ReadinessResponseSchema)(JSON.parse(rawText));
          expect(readyBody.ok).toBe(false);
          expect(readyBody.mode).toBe("postgres");
          expect(readyBody.checks).toEqual({
            database: "ok",
            schema: "error",
            schemas: scenario.expected,
          });
        }
      }),
  );

  it.live("leaves one span and no log line when the check passes", () =>
    Effect.gen(function* () {
      const { logs, spans, status } = yield* recordReadinessCheck(
        makeCatalogSqlLayer(ALL_REQUIRED_RELATIONS),
      );

      expect(status).toBe(200);
      expect({ logLines: logs.length, spans: spans.map((span) => span.kind) }).toEqual({
        logLines: 0,
        spans: ["server"],
      });
    }),
  );

  it.live("records a missing table as an error span, a response log line and a warning", () =>
    Effect.gen(function* () {
      const { logs, spans, status } = yield* recordReadinessCheck(
        makeCatalogSqlLayer(ALL_REQUIRED_RELATIONS.filter((name) => name !== "oauthClient")),
      );

      expect(status).toBe(503);
      expect(spans.map((span) => span.kind)).toEqual(["server"]);
      expect(spans[0]?.status).toMatchObject({ _tag: "Ended", exit: { _tag: "Failure" } });
      expect(logs).toMatchObject([
        {
          level: "Warn",
          message: "Readiness check failed",
          reason: "Missing tables or indexes: oauthClient",
          status: undefined,
        },
        { level: "Info", message: "Sent HTTP response", reason: undefined, status: 503 },
      ]);
    }),
  );

  it.live("records an unreachable database as an error span, a log line and a warning", () =>
    Effect.gen(function* () {
      // Nothing listens on port 1, so the real driver fails as it does when the database is down.
      const { logs, spans, status } = yield* recordReadinessCheck(
        makePostgresSqlLayer(Redacted.make("postgres://peal:synthetic_pw@127.0.0.1:1/peal"), 1),
      );

      expect(status).toBe(503);
      expect(spans.map((span) => span.kind)).toEqual(["server"]);
      expect(spans[0]?.status).toMatchObject({ _tag: "Ended", exit: { _tag: "Failure" } });
      expect(logs.map(({ level, message, status: code }) => [level, message, code])).toEqual([
        ["Warn", "Readiness check failed", undefined],
        ["Info", "Sent HTTP response", 503],
      ]);
      expect(logs[0]?.reason).toBe(
        "PgConnection: Failed to connect: connect ECONNREFUSED [REDACTED_IP]:1",
      );
    }),
  );

  it.live("keeps credentials out of the warning when the driver error holds the address", () =>
    Effect.gen(function* () {
      const { logs } = yield* recordReadinessCheck(
        Layer.effect(
          SqlClient.SqlClient,
          makeFakeSqlClient(() =>
            Effect.fail(
              makeSqlConnectionError(
                "ECONNREFUSED postgres://peal:top_secret_password_99@internal-db.local:5432/peal",
              ),
            ),
          ),
        ),
      );

      expect(logs[0]?.reason).toBe(
        "ECONNREFUSED postgres://[REDACTED]:[REDACTED]@internal-db.local:5432/peal",
      );
    }),
  );

  it.live("gives the error code when the driver error has no message", () =>
    Effect.gen(function* () {
      const cause = Object.assign(new AggregateError([]), { code: "ECONNREFUSED" });
      const { logs } = yield* recordReadinessCheck(
        Layer.effect(
          SqlClient.SqlClient,
          makeFakeSqlClient(() =>
            Effect.fail(
              new SqlError.SqlError({
                reason: new SqlError.ConnectionError({ cause, message: "Failed to connect" }),
              }),
            ),
          ),
        ),
      );

      expect(logs[0]?.reason).toBe("Failed to connect: ECONNREFUSED");
    }),
  );

  it.effect("bounds a hung database probe with the readiness timeout and returns ok=false", () =>
    Effect.gen(function* () {
      const hangingSql = yield* makeFakeSqlClient(() => Effect.never);
      const capture = makeLogCapture();

      const probeFiber = yield* handleReadinessCheck({
        databaseConfigured: true,
        headers: Headers.empty,
        sql: hangingSql,
        timeout: DEFAULT_READINESS_TIMEOUT,
      }).pipe(Effect.provide(capture.layer), Effect.forkChild);

      yield* TestClock.adjust(Duration.sum(DEFAULT_READINESS_TIMEOUT, Duration.millis(10)));
      const result = yield* Fiber.join(probeFiber);

      expect(result.ok).toBe(false);
      expect(result.mode).toBe("postgres");
      expect(result.checks).toEqual({
        database: "error",
        schema: "error",
        schemas: {
          auth: "error",
          domain: "error",
          operational: "error",
        },
      });
      expect(capture.logs).toHaveLength(1);
      expect(capture.logs[0]?.reason).toBe("Operation timed out after '3s'");
    }),
  );

  it.live("warns and reports database=error when the catalog query returns a malformed row", () =>
    Effect.gen(function* () {
      const { body, logs, status } = yield* recordReadinessCheck(
        Layer.effect(
          SqlClient.SqlClient,
          makeFakeSqlClient(() => Effect.succeed([{ ok: 0 }])),
        ),
      );

      expect(status).toBe(503);
      expect(body.ok).toBe(false);
      expect(body.checks).toEqual({
        database: "error",
        schema: "error",
        schemas: {
          auth: "error",
          domain: "error",
          operational: "error",
        },
      });
      expect(logs).toMatchObject([
        { level: "Warn", message: "Readiness check failed", status: undefined },
        { level: "Info", message: "Sent HTTP response", reason: undefined, status: 503 },
      ]);
      const reason = Schema.decodeUnknownSync(Schema.String)(logs[0]?.reason);
      expect(reason).toContain("name");
    }),
  );
});

describe.skipIf(!postgresUrl)("PostgreSQL live readiness (/readyz) integration", () => {
  it.live(
    "returns HTTP 200 against a migrated Postgres stack and reports schema=error against an empty isolated schema",
    () =>
      Effect.gen(function* () {
        const dbUrl = postgresUrl;
        if (dbUrl === undefined || dbUrl.length === 0) {
          return;
        }

        const redactedUrl = Redacted.make(dbUrl);
        const config = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: false,
          databaseUrl: Option.some(redactedUrl),
        });

        const sqlLayer = makePostgresWriterLayer(redactedUrl, 4);
        const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
        const payments = makePaymentProviderMemory();
        const adExec = makeAdExecutorMemory();

        const baseInfra = Layer.mergeAll(
          config,
          sqlLayer,
          fakeHttp,
          OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
        );
        const authAndVault = Layer.mergeAll(
          PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
          TokenVaultLive.pipe(Layer.provide(baseInfra)),
        );
        const fullInfra = Layer.mergeAll(
          baseInfra,
          authAndVault,
          AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
          AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureCascadeLive,
          ReconnectAlertsLive,
          payments.layer,
          PublishDispatcherLive,
          adExec.layer,
        ).pipe(Layer.provide(fullInfra));
        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sqlLayer, externals))),
        );

        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const readyRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/readyz")),
        );
        expect(readyRes.status).toBe(200);
        expect(readyRes.headers.get("cache-control")).toBe("no-store");

        const readyRaw = yield* Effect.promise(() => readyRes.json());
        const readyBody = Schema.decodeUnknownSync(ReadinessResponseSchema)(readyRaw);
        expect(readyBody.ok).toBe(true);
        expect(readyBody.mode).toBe("postgres");
        expect(readyBody.checks).toEqual({
          database: "ok",
          schema: "ok",
          schemas: {
            auth: "ok",
            domain: "ok",
            operational: "ok",
          },
        });

        // Verify unmigrated schema detection without mutating any real tables:
        // set a transaction-local search_path to an empty ephemeral schema.
        const emptySchemaStatus = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const emptySchemaName = `peal_readyz_empty_${String(Date.now())}`;

          return yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`CREATE SCHEMA ${sql(emptySchemaName)}`;
              yield* sql`SET LOCAL search_path TO ${sql(emptySchemaName)}`;

              const status = yield* handleReadinessCheck({
                databaseConfigured: true,
                headers: Headers.empty,
                sql,
              });

              yield* sql`DROP SCHEMA ${sql(emptySchemaName)}`;

              return status;
            }),
          );
        }).pipe(Effect.provide(sharedLayer));

        expect(emptySchemaStatus.ok).toBe(false);
        expect(emptySchemaStatus.mode).toBe("postgres");
        expect(emptySchemaStatus.checks).toEqual({
          database: "ok",
          schema: "error",
          schemas: {
            auth: "error",
            domain: "error",
            operational: "error",
          },
        });

        // Verify the pg_catalog.pg_class probe takes no lock on user tables, even while another
        // connection holds an ACCESS EXCLUSIVE lock on a required table.
        const lockedTableStatus = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const lockHeld = yield* Deferred.make<void>();
          const releaseLock = yield* Deferred.make<void>();

          const lockFiber = yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`LOCK TABLE peal_audit_events IN ACCESS EXCLUSIVE MODE`;
                yield* Deferred.succeed(lockHeld, undefined);
                yield* Deferred.await(releaseLock);
              }),
            )
            .pipe(Effect.forkChild);

          return yield* Effect.gen(function* () {
            yield* Deferred.await(lockHeld);

            return yield* handleReadinessCheck({
              databaseConfigured: true,
              headers: Headers.empty,
              sql,
              timeout: Duration.seconds(2),
            });
          }).pipe(
            Effect.ensuring(
              Deferred.succeed(releaseLock, undefined).pipe(
                Effect.andThen(Fiber.join(lockFiber)),
                Effect.ignore,
              ),
            ),
          );
        }).pipe(Effect.provide(sharedLayer));

        expect(lockedTableStatus.ok).toBe(true);
        expect(lockedTableStatus.checks).toEqual({
          database: "ok",
          schema: "ok",
          schemas: {
            auth: "ok",
            domain: "ok",
            operational: "ok",
          },
        });
      }),
  );
});
