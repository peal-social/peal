import { createHash, randomBytes } from "node:crypto";
import * as ObjectHost from "@alchemy.run/effect-cluster/ObjectHost";
import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import { SqlError, UnknownError } from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import {
  PealBetterAuth,
  PealBetterAuthLive,
  resolveGrantedTokenPostgres,
  sha256Base64UrlUnpadded,
} from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const API = "https://api.peal.example";
const APP = "https://app.peal.example";
const MCP_RESOURCE = `${API}/api/mcp`;
const REDIRECT = "https://client.example/cb";
const AGENT_SCOPES = "openid offline_access workspace:read workspace:publish";

const SignUpSchema = Schema.Struct({ user: Schema.Struct({ id: Schema.String }) });
const ClientSchema = Schema.Struct({ client_id: Schema.String });
const RedirectSchema = Schema.Struct({ url: Schema.String });
const TokenSchema = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
});
const JwtClaimsSchema = Schema.Struct({
  iat: Schema.Finite,
  sid: Schema.optional(Schema.String),
});

interface FakeGrantRow {
  readonly app_status: string | null;
  readonly app_workspace_id: string | null;
  readonly client_disabled: boolean | null;
  readonly consent_created_at: Date | string | null;
  readonly consent_scopes: readonly string[] | string | number | null;
  readonly consent_workspace_id: string | null;
  readonly session_expires_at: Date | string | null;
  readonly session_found: boolean | null;
}

interface FakeSqlResponse {
  readonly fail?: boolean;
  readonly rows: readonly FakeGrantRow[];
}

const CountRowsSchema = Schema.Array(Schema.Struct({ cnt: Schema.Finite }));

const makeFakeSqlClient = (
  handler: (sql: string, params: readonly unknown[]) => FakeSqlResponse,
) => {
  const queries: Array<{ readonly params: readonly unknown[]; readonly sql: string }> = [];
  const fakeConnection: Connection = {
    execute: (sql, params) => {
      queries.push({ params, sql: sql.replace(/\s+/gu, " ").trim() });
      const res = handler(sql, params);
      if (res.fail === true) {
        return Effect.fail(
          new SqlError({
            reason: new UnknownError({
              cause: new Error("synthetic sql outage"),
              message: "synthetic sql outage",
              operation: "query",
            }),
          }),
        );
      }

      return Effect.succeed(res.rows);
    },
    executeRaw: () => Effect.succeed([]),
    executeStream: () => Stream.empty,
    executeUnprepared: () => Effect.succeed([]),
    executeValues: () => Effect.succeed([]),
    executeValuesUnprepared: () => Effect.succeed([]),
  };

  return Effect.map(
    SqlClient.make({
      acquirer: Effect.succeed(fakeConnection),
      compiler: PgClient.makeCompiler(),
      driver: "pg",
      spanAttributes: [],
    }).pipe(Effect.provide(Reactivity.layer)),
    (sql) => ({ queries, sql }),
  );
};

const baseValidRow = (overrides: Partial<FakeGrantRow> = {}): FakeGrantRow => ({
  app_status: "active",
  app_workspace_id: "ws_1",
  client_disabled: false,
  consent_created_at: new Date("2026-12-20T00:00:00.000Z"),
  consent_scopes: ["openid", "workspace:read"],
  consent_workspace_id: "ws_1",
  session_expires_at: new Date("2026-12-26T00:00:00.000Z"),
  session_found: true,
  ...overrides,
});

const baseKey = {
  clientId: "cli_1",
  issuedAtMs: Date.parse("2026-12-20T00:00:00.000Z"),
  userId: "usr_1",
  workspaceId: "ws_1",
} as const;

const NOW_MS = Date.parse("2026-12-25T12:00:00.000Z");

describe("resolveGrantedTokenPostgres single-query evaluation", () => {
  it.live(
    "executes one parameterized query with session check when sid is present, and skips session table when sid is absent or empty",
    () =>
      Effect.gen(function* () {
        const { queries, sql } = yield* makeFakeSqlClient(() => ({ rows: [baseValidRow()] }));

        const withSid = yield* resolveGrantedTokenPostgres(
          sql,
          baseKey,
          { scopes: ["openid", "workspace:read", "workspace:publish"], sessionId: "sess_1" },
          NOW_MS,
        );
        expect(withSid).toEqual({
          active: true,
          clientId: "cli_1",
          scopes: ["openid", "workspace:read"],
          userId: "usr_1",
          workspaceId: "ws_1",
        });
        expect(queries).toHaveLength(1);
        expect(queries[0]?.sql).toContain('FROM "session"');
        expect(queries[0]?.params).toContain("sess_1");

        queries.length = 0;
        const withoutSid = yield* resolveGrantedTokenPostgres(
          sql,
          baseKey,
          { scopes: ["workspace:read"], sessionId: undefined },
          NOW_MS,
        );
        expect(withoutSid).toEqual({
          active: true,
          clientId: "cli_1",
          scopes: ["workspace:read"],
          userId: "usr_1",
          workspaceId: "ws_1",
        });
        expect(queries).toHaveLength(1);
        expect(queries[0]?.sql).not.toContain('FROM "session"');

        queries.length = 0;
        const emptySid = yield* resolveGrantedTokenPostgres(
          sql,
          baseKey,
          { scopes: ["workspace:read"], sessionId: "" },
          NOW_MS,
        );
        expect(emptySid.active).toBe(true);
        expect(queries).toHaveLength(1);
        expect(queries[0]?.sql).not.toContain('FROM "session"');
      }),
  );

  it.live(
    "enforces session, app, client, workspace, consent timestamp, scope, schema, and SqlError fail-closed rules",
    () =>
      Effect.gen(function* () {
        let nextResponse: FakeSqlResponse = { rows: [baseValidRow()] };
        const { sql } = yield* makeFakeSqlClient(() => nextResponse);
        const check = (
          overrides: Partial<FakeGrantRow>,
          opts: {
            readonly issuedAtMs?: number;
            readonly nowMs?: number;
            readonly sessionId?: string | null;
            readonly tokenScopes?: readonly string[];
          } = {},
        ) => {
          nextResponse = { rows: [baseValidRow(overrides)] };

          return resolveGrantedTokenPostgres(
            sql,
            {
              ...baseKey,
              ...(opts.issuedAtMs !== undefined ? { issuedAtMs: opts.issuedAtMs } : {}),
            },
            {
              scopes: opts.tokenScopes ?? ["openid", "workspace:read"],
              sessionId: opts.sessionId === undefined ? "sess_1" : opts.sessionId,
            },
            opts.nowMs ?? NOW_MS,
          );
        };

        // Missing session row when sid is present -> rejected
        expect((yield* check({ session_expires_at: null, session_found: null })).active).toBe(
          false,
        );
        // Expired session (strictly past and exact boundary expiresAt === nowMs) -> rejected
        expect((yield* check({ session_expires_at: new Date(NOW_MS - 1) })).active).toBe(false);
        expect((yield* check({ session_expires_at: new Date(NOW_MS) })).active).toBe(false);
        // Session with null expiresAt when session_found === true -> allowed (matches verifySessionNotExpired)
        expect((yield* check({ session_expires_at: null, session_found: true })).active).toBe(true);
        // Session with ISO string expiresAt in the future -> allowed
        expect(
          (yield* check({ session_expires_at: new Date(NOW_MS + 1).toISOString() })).active,
        ).toBe(true);

        // Revoked peal_oauth_apps -> rejected
        expect((yield* check({ app_status: "revoked" })).active).toBe(false);
        // Self-registered client (no peal_oauth_apps row) -> allowed
        expect((yield* check({ app_status: null, app_workspace_id: null })).active).toBe(true);
        // Disabled oauthClient -> rejected; null disabled -> allowed
        expect((yield* check({ client_disabled: true })).active).toBe(false);
        expect((yield* check({ client_disabled: null })).active).toBe(true);

        // App workspace mismatch -> rejected
        expect((yield* check({ app_workspace_id: "ws_other" })).active).toBe(false);

        // Missing consent columns -> rejected
        expect((yield* check({ consent_workspace_id: null })).active).toBe(false);
        expect((yield* check({ consent_scopes: null })).active).toBe(false);
        expect((yield* check({ consent_created_at: null })).active).toBe(false);

        // Token issued before consent.createdAt -> rejected; equal -> allowed
        expect(
          (yield* check(
            { consent_created_at: new Date("2026-12-20T00:00:01.000Z") },
            { issuedAtMs: Date.parse("2026-12-20T00:00:00.999Z") },
          )).active,
        ).toBe(false);
        expect(
          (yield* check(
            { consent_created_at: new Date("2026-12-20T00:00:01.000Z") },
            { issuedAtMs: Date.parse("2026-12-20T00:00:01.000Z") },
          )).active,
        ).toBe(true);

        // Space-separated string scopes column decoded and intersected
        const strScopes = yield* check(
          { consent_scopes: "openid workspace:read" },
          { tokenScopes: ["openid", "workspace:publish", "workspace:read"] },
        );
        expect(strScopes).toEqual({
          active: true,
          clientId: "cli_1",
          scopes: ["openid", "workspace:read"],
          userId: "usr_1",
          workspaceId: "ws_1",
        });

        // Empty result set -> fail closed
        nextResponse = { rows: [] };
        expect(
          (yield* resolveGrantedTokenPostgres(
            sql,
            baseKey,
            { scopes: ["workspace:read"], sessionId: "sess_1" },
            NOW_MS,
          )).active,
        ).toBe(false);

        // SchemaError (malformed row) -> fail closed
        nextResponse = { rows: [baseValidRow({ consent_scopes: 42 })] };
        expect(
          (yield* resolveGrantedTokenPostgres(
            sql,
            baseKey,
            { scopes: ["workspace:read"], sessionId: "sess_1" },
            NOW_MS,
          )).active,
        ).toBe(false);

        // SqlError -> fail closed
        nextResponse = { fail: true, rows: [] };
        expect(
          (yield* resolveGrantedTokenPostgres(
            sql,
            baseKey,
            { scopes: ["workspace:read"], sessionId: "sess_1" },
            NOW_MS,
          )).active,
        ).toBe(false);
      }),
  );

  it.live(
    "early-returns inactive without hitting OperationalStore when workspaceId or issuedAtMs is null",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let appLookups = 0;
          const baseStore = yield* Effect.provide(OperationalStore, OperationalStoreMemory);
          const countingStoreLayer = Layer.succeed(OperationalStore, {
            ...baseStore,
            findOAuthAppByClientId: (clientId) => {
              appLookups += 1;

              return baseStore.findOAuthAppByClientId(clientId);
            },
          });
          const cfg = ServerConfigTest({ apiUrl: API, appUrl: APP, billingEnabled: false });
          const authLayer = PealBetterAuthLive.pipe(
            Layer.provide(Layer.mergeAll(cfg, countingStoreLayer)),
          );

          yield* Effect.gen(function* () {
            const betterAuth = yield* PealBetterAuth;
            const noWsToken = `opaque_no_ws_${randomBytes(12).toString("hex")}`;
            const noWsHash = yield* sha256Base64UrlUnpadded(noWsToken);
            const noCreatedToken = `opaque_no_created_${randomBytes(12).toString("hex")}`;
            const noCreatedHash = yield* sha256Base64UrlUnpadded(noCreatedToken);
            const expiresAt = new Date(Date.now() + 3_600_000);

            yield* Effect.promise(async () => {
              const { adapter } = await betterAuth.auth.$context;
              await adapter.create({
                data: {
                  clientId: "cli_early",
                  createdAt: new Date(),
                  expiresAt,
                  scopes: ["workspace:read"],
                  token: noWsHash,
                  userId: "usr_early",
                },
                model: "oauthAccessToken",
              });
              await adapter.create({
                data: {
                  clientId: "cli_early",
                  expiresAt,
                  referenceId: "ws_early",
                  scopes: ["workspace:read"],
                  token: noCreatedHash,
                  userId: "usr_early",
                },
                model: "oauthAccessToken",
              });
            });

            appLookups = 0;
            const noWsOutcome = yield* betterAuth.verifyOAuthBearer(noWsToken);
            expect(noWsOutcome).toEqual({
              active: false,
              scopes: [],
            });
            const noCreatedOutcome = yield* betterAuth.verifyOAuthBearer(noCreatedToken);
            expect(noCreatedOutcome).toEqual({
              active: false,
              scopes: [],
            });
            expect(appLookups).toBe(0);
          }).pipe(Effect.provide(authLayer));
        }),
      ),
  );
});

const makeCountingPostgresLayer = (
  databaseUrl: string,
  state: {
    failNextQuery: boolean;
    readonly queries: string[];
    recording: boolean;
  },
) => {
  const realLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 8);
  const wrapConnection = (conn: Connection): Connection => ({
    ...conn,
    execute: (sql, params, transformRows) => {
      if (state.recording) {
        state.queries.push(sql.replace(/\s+/gu, " ").trim());
      }
      if (state.failNextQuery) {
        state.failNextQuery = false;

        return Effect.fail(
          new SqlError({
            reason: new UnknownError({
              cause: new Error("synthetic postgres error"),
              message: "synthetic postgres error",
              operation: "query",
            }),
          }),
        );
      }

      return conn.execute(sql, params, transformRows);
    },
    executeRaw: (sql, params) => {
      if (state.recording) {
        state.queries.push(sql.replace(/\s+/gu, " ").trim());
      }

      return conn.executeRaw(sql, params);
    },
    executeUnprepared: (sql, params, transformRows) => {
      if (state.recording) {
        state.queries.push(sql.replace(/\s+/gu, " ").trim());
      }

      return conn.executeUnprepared(sql, params, transformRows);
    },
  });

  return Layer.effect(
    SqlClient.SqlClient,
    Effect.gen(function* () {
      const real = yield* SqlClient.SqlClient;

      return yield* SqlClient.make({
        acquirer: Effect.map(real.reserve, wrapConnection),
        compiler: PgClient.makeCompiler(),
        driver: "pg",
        spanAttributes: [],
      });
    }),
  ).pipe(Layer.provide(Layer.merge(realLayer, Reactivity.layer)));
};

const makePostgresHarness = Effect.fn(function* () {
  const databaseUrl = yield* ownDatabase;
  const queryState = { failNextQuery: false, queries: [] as string[], recording: false };
  const sqlLayer = makeCountingPostgresLayer(databaseUrl, queryState);
  const cfg = ServerConfigTest({
    apiUrl: API,
    appUrl: APP,
    billingEnabled: false,
    databaseUrl: Option.some(Redacted.make(databaseUrl)),
  });
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const sharedInfra = Layer.mergeAll(
    cfg,
    fakeHttp,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, cfg))),
  );
  const storage = OperationalStorePostgres.pipe(Layer.provideMerge(sqlLayer));
  const baseInfra = Layer.mergeAll(sharedInfra, storage);
  const authAndVault = Layer.mergeAll(PealBetterAuthLive, TokenVaultLive).pipe(
    Layer.provide(baseInfra),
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
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(fullInfra));
  const appLayer = Layer.mergeAll(
    fullInfra,
    externals,
    makePealRuntimeInMemory().layer.pipe(Layer.provide(externals)),
  );
  const ctx = yield* Layer.build(appLayer);
  const { dispose, handler } = HttpRouter.toWebHandler(
    PealFullServerRoutes.pipe(Layer.provide(Layer.succeedContext(ctx))),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));

  return yield* Effect.gen(function* () {
    const betterAuth = yield* PealBetterAuth;
    const store = yield* OperationalStore;
    const sql = yield* SqlClient.SqlClient;
    yield* ObjectHost.migrate(sql);

    const send = (
      path: string,
      init: {
        readonly body?: Readonly<Record<string, Schema.Json>>;
        readonly cookie?: string;
        readonly form?: Readonly<Record<string, string>>;
      } = {},
    ) => {
      const headers = new globalThis.Headers({ origin: APP });
      if (init.cookie !== undefined) {
        headers.set("cookie", init.cookie);
      }
      let body: string | undefined;
      if (init.body !== undefined) {
        headers.set("content-type", "application/json");
        body = JSON.stringify(init.body);
      } else if (init.form !== undefined) {
        headers.set("content-type", "application/x-www-form-urlencoded");
        body = new URLSearchParams(init.form).toString();
      }

      return Effect.promise(() =>
        handler(
          new Request(`${API}${path}`, {
            ...(body !== undefined ? { body } : {}),
            headers,
            method: body !== undefined ? "POST" : "GET",
          }),
        ),
      );
    };

    const json = <S extends Schema.Decoder<unknown, never>>(res: Response, schema: S) =>
      Effect.promise(() => res.json()).pipe(Effect.map(Schema.decodeUnknownSync(schema)));

    const setupOAuthSession = Effect.fn(function* (workspaceId: string) {
      const email = `alice-${randomBytes(4).toString("hex")}@peal.example`;
      const signUpRes = yield* send("/api/auth/sign-up/email", {
        body: { email, name: "Alice", password: "Synthetic-Pass!2026" },
      });
      expect(signUpRes.status).toBe(200);
      const cookie = signUpRes.headers
        .getSetCookie()
        .map((entry) => entry.split(";")[0] ?? "")
        .join("; ");
      const userId = (yield* json(signUpRes, SignUpSchema)).user.id;
      yield* store.upsertMembership({
        email,
        mfaEnabled: false,
        name: "Alice",
        role: "owner",
        userId,
        workspaceId,
      });

      const regRes = yield* send("/api/auth/oauth2/register", {
        body: {
          application_type: "web",
          client_name: "Synthetic Agent",
          grant_types: ["authorization_code", "refresh_token"],
          redirect_uris: [REDIRECT],
          response_types: ["code"],
          scope: AGENT_SCOPES,
          token_endpoint_auth_method: "none",
        },
      });
      expect(regRes.status).toBe(201);
      const clientId = (yield* json(regRes, ClientSchema)).client_id;

      const verifier = randomBytes(32).toString("base64url");
      const query = new URLSearchParams({
        client_id: clientId,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        redirect_uri: REDIRECT,
        resource: MCP_RESOURCE,
        response_type: "code",
        scope: AGENT_SCOPES,
        state: "st1",
      });
      const authRes = yield* send(`/api/auth/oauth2/authorize?${query.toString()}`, { cookie });
      const oauthQuery = (authRes.headers.get("location") ?? "").split("?")[1] ?? "";
      const consentRes = yield* send("/api/auth/oauth2/consent", {
        body: { accept: true, oauth_query: oauthQuery, workspace_id: workspaceId },
        cookie,
      });
      expect(consentRes.status).toBe(200);
      const { url } = yield* json(consentRes, RedirectSchema);
      const code = new URL(url).searchParams.get("code") ?? "";
      const tokRes = yield* send("/api/auth/oauth2/token", {
        form: {
          client_id: clientId,
          code,
          code_verifier: verifier,
          grant_type: "authorization_code",
          redirect_uri: REDIRECT,
          resource: MCP_RESOURCE,
        },
      });
      expect(tokRes.status).toBe(200);
      const tokens = yield* json(tokRes, TokenSchema);
      const claims = Schema.decodeUnknownSync(JwtClaimsSchema)(
        JSON.parse(Buffer.from(tokens.access_token.split(".")[1] ?? "", "base64url").toString()),
      );

      // Warm JWKS cache so measurements count only grant resolution queries.
      expect((yield* betterAuth.verifyOAuthBearer(tokens.access_token)).active).toBe(true);

      return {
        accessToken: tokens.access_token,
        clientId,
        issuedAtMs: claims.iat * 1000,
        sessionId: claims.sid ?? "",
        userId,
      };
    });

    const measureVerify = Effect.fn(function* (token: string) {
      queryState.queries.length = 0;
      queryState.recording = true;
      const outcome = yield* betterAuth
        .verifyOAuthBearer(token)
        .pipe(Effect.ensuring(Effect.sync(() => (queryState.recording = false))));

      return { outcome, queries: [...queryState.queries] };
    });

    return { betterAuth, measureVerify, queryState, setupOAuthSession, sql, store };
  }).pipe(Effect.provide(Layer.succeedContext(ctx)));
});

describe.skipIf(postgresUrl.length === 0)(
  "OAuth bearer grant resolution in a single Postgres 18 query",
  () => {
    it.live(
      "uses 1 SQL query for JWT with sid, 1 query skipping session for token without sid, and 0 grant queries when workspaceId is absent",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const h = yield* makePostgresHarness();
            const wsId = `ws_count_${randomBytes(4).toString("hex")}`;
            const session = yield* h.setupOAuthSession(wsId);
            expect(session.sessionId.length).toBeGreaterThan(0);

            // 1. Valid JWT with sid: exactly 1 SQL query (down from 4 on main).
            const jwtWithSid = yield* h.measureVerify(session.accessToken);
            expect(jwtWithSid.outcome).toEqual({
              active: true,
              clientId: session.clientId,
              scopes: AGENT_SCOPES.split(" "),
              userId: session.userId,
              workspaceId: wsId,
            });
            expect(jwtWithSid.queries).toHaveLength(1);
            expect(jwtWithSid.queries[0]).toContain('FROM "session"');

            // 2. Direct single-query verification without sid: 1 SQL query, does not touch "session".
            h.queryState.queries.length = 0;
            h.queryState.recording = true;
            const jwtWithoutSid = yield* resolveGrantedTokenPostgres(
              h.sql,
              {
                clientId: session.clientId,
                issuedAtMs: session.issuedAtMs,
                userId: session.userId,
                workspaceId: wsId,
              },
              { scopes: ["openid", "workspace:read"], sessionId: undefined },
              Date.now(),
            ).pipe(Effect.ensuring(Effect.sync(() => (h.queryState.recording = false))));
            expect(jwtWithoutSid).toEqual({
              active: true,
              clientId: session.clientId,
              scopes: ["openid", "workspace:read"],
              userId: session.userId,
              workspaceId: wsId,
            });
            expect(h.queryState.queries).toHaveLength(1);
            expect(h.queryState.queries[0]).not.toContain('FROM "session"');

            // 3. Opaque token without sid: 1 oauthAccessToken lookup + 1 grant query (down from 4 total).
            const opaqueNoSid = `opaque_no_sid_${randomBytes(12).toString("hex")}`;
            const opaqueNoSidHash = yield* sha256Base64UrlUnpadded(opaqueNoSid);
            yield* Effect.promise(async () => {
              const { adapter } = await h.betterAuth.auth.$context;
              await adapter.create({
                data: {
                  clientId: session.clientId,
                  createdAt: new Date(),
                  expiresAt: new Date(Date.now() + 3_600_000),
                  referenceId: wsId,
                  scopes: ["workspace:read", "ads:propose"],
                  token: opaqueNoSidHash,
                  userId: session.userId,
                },
                model: "oauthAccessToken",
              });
            });
            const opaqueRes = yield* h.measureVerify(opaqueNoSid);
            expect(opaqueRes.outcome).toEqual({
              active: true,
              clientId: session.clientId,
              scopes: ["workspace:read"],
              userId: session.userId,
              workspaceId: wsId,
            });
            expect(opaqueRes.queries).toHaveLength(2);
            expect(opaqueRes.queries[1]).not.toContain('FROM "session"');

            // 4. Opaque token with null workspaceId: 1 oauthAccessToken lookup + 0 grant queries (down from 3 total).
            const opaqueNoWs = `opaque_no_ws_${randomBytes(12).toString("hex")}`;
            const opaqueNoWsHash = yield* sha256Base64UrlUnpadded(opaqueNoWs);
            yield* Effect.promise(async () => {
              const { adapter } = await h.betterAuth.auth.$context;
              await adapter.create({
                data: {
                  clientId: session.clientId,
                  createdAt: new Date(),
                  expiresAt: new Date(Date.now() + 3_600_000),
                  scopes: ["workspace:read"],
                  token: opaqueNoWsHash,
                  userId: session.userId,
                },
                model: "oauthAccessToken",
              });
            });
            const noWsRes = yield* h.measureVerify(opaqueNoWs);
            expect(noWsRes.outcome).toEqual({ active: false, scopes: [] });
            expect(noWsRes.queries).toHaveLength(1);
          }),
        ),
      30_000,
    );

    it.live(
      "enforces all security branches, duplicate consent deduplication, TestClock expiry, and SqlError fail-closed on Postgres 18",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const h = yield* makePostgresHarness();
            const wsId = `ws_sec_${randomBytes(4).toString("hex")}`;
            const session = yield* h.setupOAuthSession(wsId);

            // Scope intersection: narrow consent scopes in Postgres jsonb.
            yield* h.sql`
              UPDATE "oauthConsent"
              SET "scopes" = '["openid","workspace:read"]'::jsonb
              WHERE "clientId" = ${session.clientId}
                AND "userId" = ${session.userId}
                AND "referenceId" = ${wsId}
            `;
            const narrowed = yield* h.measureVerify(session.accessToken);
            expect(narrowed.outcome).toEqual({
              active: true,
              clientId: session.clientId,
              scopes: ["openid", "workspace:read"],
              userId: session.userId,
              workspaceId: wsId,
            });
            expect(narrowed.queries).toHaveLength(1);

            // Duplicate oauthConsent rows: LIMIT 1 lateral subquery prevents row multiplication.
            yield* h.sql`
              INSERT INTO "oauthConsent" (
                "id", "clientId", "userId", "referenceId", "scopes", "createdAt", "updatedAt"
              ) VALUES (
                ${`dup_${randomBytes(8).toString("hex")}`},
                ${session.clientId},
                ${session.userId},
                ${wsId},
                '["openid","workspace:read"]'::jsonb,
                ${new Date(session.issuedAtMs - 10_000)},
                ${new Date()}
              )
            `;
            const dupCount = yield* h.sql`
              SELECT count(*)::int AS cnt
              FROM "oauthConsent"
              WHERE "clientId" = ${session.clientId}
                AND "userId" = ${session.userId}
                AND "referenceId" = ${wsId}
            `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(CountRowsSchema)));
            expect(dupCount[0]?.cnt).toBe(2);
            const afterDup = yield* h.measureVerify(session.accessToken);
            expect(afterDup.outcome.active).toBe(true);
            expect(afterDup.queries).toHaveLength(1);

            // SqlError fail-closed.
            h.queryState.failNextQuery = true;
            const onSqlErr = yield* h.measureVerify(session.accessToken);
            expect(onSqlErr.outcome).toEqual({ active: false, scopes: [] });
            expect(onSqlErr.queries).toHaveLength(1);

            // Workspace mismatch: peal_oauth_apps.workspace_id !== oauthConsent.referenceId.
            const appId = `oapp_${randomBytes(6).toString("hex")}`;
            yield* h.store.createOAuthApp({
              clientId: session.clientId,
              createdAtIso: "2026-12-17T00:00:00.000Z",
              createdByUserId: session.userId,
              id: appId,
              name: "Bound App",
              redirectUri: REDIRECT,
              scopes: ["workspace:read"],
              status: "active",
              workspaceId: `ws_other_${randomBytes(4).toString("hex")}`,
            });
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(false);

            // Fix app workspace to match -> active again.
            yield* h.sql`
              UPDATE peal_oauth_apps SET workspace_id = ${wsId} WHERE id = ${appId}
            `;
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(true);

            // Revoked peal_oauth_apps -> rejected.
            yield* h.sql`
              UPDATE peal_oauth_apps SET status = 'revoked' WHERE id = ${appId}
            `;
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(false);
            yield* h.sql`
              UPDATE peal_oauth_apps SET status = 'active' WHERE id = ${appId}
            `;

            // Disabled oauthClient -> rejected.
            yield* h.sql`
              UPDATE "oauthClient" SET "disabled" = TRUE WHERE "clientId" = ${session.clientId}
            `;
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(false);
            yield* h.sql`
              UPDATE "oauthClient" SET "disabled" = FALSE WHERE "clientId" = ${session.clientId}
            `;

            // issuedAtMs < consent.createdAt -> rejected.
            yield* h.sql`
              UPDATE "oauthConsent"
              SET "createdAt" = ${new Date(session.issuedAtMs + 60_000)}
              WHERE "clientId" = ${session.clientId}
                AND "userId" = ${session.userId}
                AND "referenceId" = ${wsId}
            `;
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(false);
            yield* h.sql`
              UPDATE "oauthConsent"
              SET "createdAt" = ${new Date(session.issuedAtMs - 60_000)}
              WHERE "clientId" = ${session.clientId}
                AND "userId" = ${session.userId}
                AND "referenceId" = ${wsId}
            `;
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(true);

            // Expired session via DB timestamp -> rejected.
            const futureExpiry = new Date(Date.now() + 3_600_000);
            yield* h.sql`
              UPDATE "session" SET "expiresAt" = ${new Date(Date.now() - 10_000)}
              WHERE "id" = ${session.sessionId}
            `;
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(false);

            // TestClock compatibility: restore future expiry, then advance TestClock past it.
            yield* h.sql`
              UPDATE "session" SET "expiresAt" = ${futureExpiry}
              WHERE "id" = ${session.sessionId}
            `;
            const underTestClock = yield* Effect.gen(function* () {
              yield* TestClock.setTime(futureExpiry.getTime() - 1_000);
              const beforeExp = yield* h.betterAuth.verifyOAuthBearer(session.accessToken);
              yield* TestClock.setTime(futureExpiry.getTime());
              const atExp = yield* h.betterAuth.verifyOAuthBearer(session.accessToken);

              return { atExp, beforeExp };
            }).pipe(Effect.provide(TestClock.layer()));
            expect(underTestClock.beforeExp.active).toBe(true);
            expect(underTestClock.atExp.active).toBe(false);

            // Missing session row -> rejected.
            yield* h.sql`DELETE FROM "session" WHERE "id" = ${session.sessionId}`;
            expect((yield* h.measureVerify(session.accessToken)).outcome.active).toBe(false);
          }),
        ),
      30_000,
    );
  },
);
