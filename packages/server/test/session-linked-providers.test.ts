import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpHeaders from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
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

const API_URL = "https://api.peal.example";
const APP_URL = "https://app.peal.example";
const PASSWORD = "SyntheticPassword123!";

const SignUpBodySchema = Schema.Struct({
  user: Schema.Struct({ id: Schema.String }),
});

const SessionBodySchema = Schema.Struct({
  authenticated: Schema.Boolean,
  currentSessionId: Schema.optional(Schema.NullOr(Schema.String)),
  currentSessionToken: Schema.optional(Schema.NullOr(Schema.String)),
  linkedProviders: Schema.optional(Schema.Array(Schema.String)),
  user: Schema.NullOr(
    Schema.Struct({
      email: Schema.String,
      id: Schema.String,
    }),
  ),
  workspaces: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      role: Schema.String,
    }),
  ),
});

const makeCountingPostgresSqlLayer = (databaseUrl: string) => {
  const executedSql: string[] = [];
  const rawSqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 1);

  const wrapConnection = (conn: Connection): Connection => ({
    execute: (query, params, transformRows) => {
      executedSql.push(query);

      return conn.execute(query, params, transformRows);
    },
    executeRaw: (query, params) => {
      executedSql.push(query);

      return conn.executeRaw(query, params);
    },
    executeStream: (query, params, transformRows) => {
      executedSql.push(query);

      return conn.executeStream(query, params, transformRows);
    },
    executeUnprepared: (query, params, transformRows) => {
      executedSql.push(query);

      return conn.executeUnprepared(query, params, transformRows);
    },
    executeValues: (query, params) => {
      executedSql.push(query);

      return conn.executeValues(query, params);
    },
    executeValuesUnprepared: (query, params) => {
      executedSql.push(query);

      return conn.executeValuesUnprepared(query, params);
    },
  });

  const layer = Layer.effect(
    SqlClient.SqlClient,
    Effect.gen(function* () {
      const underlying = yield* SqlClient.SqlClient;

      return yield* SqlClient.make({
        acquirer: underlying.reserve.pipe(Effect.map(wrapConnection)),
        compiler: PgClient.makeCompiler(),
        driver: underlying.driver,
        spanAttributes: [],
      });
    }),
  ).pipe(Layer.provide(Layer.mergeAll(rawSqlLayer, Reactivity.layer)), Layer.orDie);

  return { executedSql, layer };
};

const makeTestServer = (sqlLayer?: Layer.Layer<SqlClient.SqlClient>) =>
  Effect.gen(function* () {
    const configLayer = ServerConfigTest({
      apiUrl: API_URL,
      appUrl: APP_URL,
      billingEnabled: false,
    });
    const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
    const payments = makePaymentProviderMemory();
    const executor = makeAdExecutorMemory();
    const storageLayer =
      sqlLayer === undefined
        ? OperationalStoreMemory
        : Layer.mergeAll(sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer)));

    const baseInfra = Layer.mergeAll(
      configLayer,
      fakeHttp,
      storageLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
      AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, configLayer))),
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
      executor.layer,
    ).pipe(Layer.provide(fullInfra));
    const context = yield* Layer.build(
      Layer.mergeAll(
        fullInfra,
        externals,
        makePealRuntimeInMemory({ manual: true }).layer.pipe(Layer.provide(externals)),
      ),
    );
    const services = Layer.succeedContext(context);
    const { dispose, handler } = HttpRouter.toWebHandler(
      PealFullServerRoutes.pipe(Layer.provide(services)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    return {
      auth: Context.get(context, AuthService),
      betterAuth: Context.get(context, PealBetterAuth),
      handler,
      store: Context.get(context, OperationalStore),
    };
  });

const signUpWithCookie = async (
  handler: (request: Request) => Promise<Response>,
  email: string,
) => {
  const res = await handler(
    new Request(`${API_URL}/api/auth/sign-up/email`, {
      body: JSON.stringify({ email, name: "Synthetic Owner", password: PASSWORD }),
      headers: { "content-type": "application/json", origin: APP_URL },
      method: "POST",
    }),
  );
  expect(res.status).toBe(200);
  const rawCookie = res.headers.get("set-cookie") ?? "";
  const cookie = rawCookie.split(";")[0] ?? "";
  expect(cookie.length).toBeGreaterThan(0);
  const parsed = Schema.decodeUnknownSync(SignUpBodySchema)(await res.json());

  return { cookie, userId: parsed.user.id };
};

describe("Deferred linkedProviders lookup", () => {
  it.effect(
    "skips Better Auth account queries during cookie auth and loads linkedProviders only on /api/session",
    () =>
      Effect.gen(function* () {
        const srv = yield* makeTestServer();
        const { cookie, userId } = yield* Effect.promise(() =>
          signUpWithCookie(srv.handler, "linked-defer@peal.example"),
        );
        const { userId: otherUserId } = yield* Effect.promise(() =>
          signUpWithCookie(srv.handler, "linked-other@peal.example"),
        );

        yield* srv.store.upsertMembership({
          email: "linked-defer@peal.example",
          mfaEnabled: false,
          name: "Synthetic Owner",
          role: "owner",
          userId,
          workspaceId: "ws_linked_defer",
        });

        const ctx = yield* Effect.promise(() => srv.betterAuth.auth.$context);
        yield* Effect.promise(async () => {
          const now = new Date();
          await ctx.adapter.create({
            data: {
              accessToken: "synthetic_oauth_access_token_google",
              accountId: "google-sub-defer-1",
              createdAt: now,
              providerId: "google",
              updatedAt: now,
              userId,
            },
            model: "account",
          });
          await ctx.adapter.create({
            data: {
              accessToken: "synthetic_oauth_access_token_google_dup",
              accountId: "google-sub-defer-2",
              createdAt: now,
              providerId: "GOOGLE",
              updatedAt: now,
              userId,
            },
            model: "account",
          });
          await ctx.adapter.create({
            data: {
              accessToken: "synthetic_oauth_access_token_github",
              accountId: "github-sub-defer",
              createdAt: now,
              providerId: "  GitHub  ",
              updatedAt: now,
              userId,
            },
            model: "account",
          });
          await ctx.adapter.create({
            data: {
              accountId: "blank-provider-defer",
              createdAt: now,
              providerId: "   ",
              updatedAt: now,
              userId,
            },
            model: "account",
          });
          await ctx.adapter.create({
            data: {
              accountId: "other-user-saml",
              createdAt: now,
              providerId: "saml-other",
              updatedAt: now,
              userId: otherUserId,
            },
            model: "account",
          });
        });

        const accountFindManyCalls: { readonly select: readonly string[] | undefined }[] = [];
        const originalFindMany = ctx.adapter.findMany.bind(ctx.adapter);
        ctx.adapter.findMany = (params) => {
          if (params.model === "account") {
            accountFindManyCalls.push({ select: params.select });
          }

          return originalFindMany(params);
        };

        // Normal cookie-authenticated request check via AuthService.resolveHeaders
        const actor = yield* srv.auth.resolveHeaders(HttpHeaders.fromInput({ cookie }));
        expect(actor._tag).toBe("Member");
        const accountReadsDuringAuth = accountFindManyCalls.length;

        // Direct getSession check
        const session = yield* srv.betterAuth.getSession(new globalThis.Headers({ cookie }));
        expect(session?.userId).toBe(userId);
        const accountReadsDuringGetSession = accountFindManyCalls.length - accountReadsDuringAuth;

        expect(accountReadsDuringAuth).toBe(0);
        expect(accountReadsDuringGetSession).toBe(0);

        // /api/session loads normalized, deduplicated non-credential linkedProviders for this user only
        accountFindManyCalls.length = 0;
        const sessionRes = yield* Effect.promise(() =>
          srv.handler(
            new Request(`${API_URL}/api/session`, {
              headers: { cookie },
              method: "GET",
            }),
          ),
        );
        expect(sessionRes.status).toBe(200);
        const sessionJson = yield* Effect.promise(() => sessionRes.json());
        const sessionBody = Schema.decodeUnknownSync(SessionBodySchema)(sessionJson);
        expect(sessionBody.authenticated).toBe(true);
        expect([...(sessionBody.linkedProviders ?? [])].toSorted()).toEqual(["github", "google"]);
        expect(sessionBody.workspaces).toEqual([{ id: "ws_linked_defer", role: "owner" }]);
        expect(accountFindManyCalls.length).toBe(1);
        expect(accountFindManyCalls[0]?.select).toEqual(["providerId"]);
      }).pipe(Effect.scoped),
  );

  it.effect("falls back to linkedProviders: [] on /api/session when account lookup fails", () =>
    Effect.gen(function* () {
      const srv = yield* makeTestServer();
      const { cookie, userId } = yield* Effect.promise(() =>
        signUpWithCookie(srv.handler, "linked-fallback@peal.example"),
      );

      const ctx = yield* Effect.promise(() => srv.betterAuth.auth.$context);
      yield* Effect.promise(async () => {
        await ctx.adapter.create({
          data: {
            accountId: "google-sub-fallback",
            createdAt: new Date(),
            providerId: "google",
            updatedAt: new Date(),
            userId,
          },
          model: "account",
        });
      });

      const originalFindMany = ctx.adapter.findMany.bind(ctx.adapter);
      ctx.adapter.findMany = (params) => {
        if (params.model === "account") {
          return Promise.reject(new Error("synthetic account read failure"));
        }

        return originalFindMany(params);
      };

      const directExit = yield* Effect.exit(srv.betterAuth.listLinkedProviders(userId));
      expect(Exit.isFailure(directExit)).toBe(true);

      const sessionRes = yield* Effect.promise(() =>
        srv.handler(
          new Request(`${API_URL}/api/session`, {
            headers: { cookie },
            method: "GET",
          }),
        ),
      );
      expect(sessionRes.status).toBe(200);
      const sessionJson = yield* Effect.promise(() => sessionRes.json());
      const sessionBody = Schema.decodeUnknownSync(SessionBodySchema)(sessionJson);
      expect(sessionBody.authenticated).toBe(true);
      expect(sessionBody.user?.id).toBe(userId);
      expect(sessionBody.linkedProviders).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live.skipIf(postgresUrl.length === 0)(
    "runs zero PostgreSQL account queries on cookie checks and selects only providerId on /api/session",
    () =>
      Effect.gen(function* () {
        const dbUrl = yield* ownDatabase;
        const counting = makeCountingPostgresSqlLayer(dbUrl);
        const srv = yield* makeTestServer(counting.layer);

        const { cookie, userId } = yield* Effect.promise(() =>
          signUpWithCookie(srv.handler, "pg-linked-defer@peal.example"),
        );

        yield* srv.store.upsertMembership({
          email: "pg-linked-defer@peal.example",
          mfaEnabled: false,
          name: "Synthetic Owner",
          role: "owner",
          userId,
          workspaceId: "ws_pg_linked_defer",
        });

        const ctx = yield* Effect.promise(() => srv.betterAuth.auth.$context);
        yield* Effect.promise(async () => {
          await ctx.adapter.create({
            data: {
              accessToken: "synthetic_pg_oauth_access_token",
              accountId: "google-pg-sub-123",
              createdAt: new Date(),
              providerId: "google",
              updatedAt: new Date(),
              userId,
            },
            model: "account",
          });
        });

        // Direct getSession: 2 SQL statements (session + user), 0 account queries
        counting.executedSql.length = 0;
        const session = yield* srv.betterAuth.getSession(new globalThis.Headers({ cookie }));
        expect(session?.userId).toBe(userId);
        const getSessionQueries = [...counting.executedSql];
        expect(getSessionQueries.filter((q) => /\bfrom\s+"?account"?\b/iu.test(q))).toHaveLength(0);
        expect(getSessionQueries).toHaveLength(2);

        // Normal cookie-authenticated check: 3 SQL statements (session + user + member/billing), 0 account queries
        counting.executedSql.length = 0;
        const actor = yield* srv.auth.resolveHeaders(HttpHeaders.fromInput({ cookie }));
        expect(actor._tag).toBe("Member");
        const authQueries = [...counting.executedSql];
        const authAccountQueries = authQueries.filter((q) => /\bfrom\s+"?account"?\b/iu.test(q));
        expect(authAccountQueries).toHaveLength(0);
        expect(authQueries).toHaveLength(3);

        // GET /api/session: loads linkedProviders via providerId-only projection
        counting.executedSql.length = 0;
        const sessionRes = yield* Effect.promise(() =>
          srv.handler(
            new Request(`${API_URL}/api/session`, {
              headers: { cookie },
              method: "GET",
            }),
          ),
        );
        expect(sessionRes.status).toBe(200);
        const sessionJson = yield* Effect.promise(() => sessionRes.json());
        const sessionBody = Schema.decodeUnknownSync(SessionBodySchema)(sessionJson);
        const sessionQueries = [...counting.executedSql];
        const sessionAccountQueries = sessionQueries.filter((q) =>
          /\bfrom\s+"?account"?\b/iu.test(q),
        );

        expect(sessionBody.authenticated).toBe(true);
        expect(sessionBody.linkedProviders).toEqual(["google"]);
        expect(sessionBody.workspaces).toEqual([{ id: "ws_pg_linked_defer", role: "owner" }]);
        expect(sessionAccountQueries).toHaveLength(1);
        expect(sessionAccountQueries[0]).toContain("providerId");
        expect(sessionAccountQueries[0]).not.toMatch(/select\s+\*/iu);
        expect(sessionAccountQueries[0]).not.toContain("password");
        expect(sessionAccountQueries[0]).not.toContain("accessToken");
      }).pipe(Effect.scoped),
    30_000,
  );
});
