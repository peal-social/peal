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
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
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
import { breakableStore } from "./support/breakable-store.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { WriterFenceClaimed } from "./support/postgres-writer.ts";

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

  const wrapConnection = (connection: Connection): Connection => ({
    execute: (query, params, transformRows) => {
      executedSql.push(query);

      return connection.execute(query, params, transformRows);
    },
    executeRaw: (query, params) => {
      executedSql.push(query);

      return connection.executeRaw(query, params);
    },
    executeStream: (query, params, transformRows) => {
      executedSql.push(query);

      return connection.executeStream(query, params, transformRows);
    },
    executeUnprepared: (query, params, transformRows) => {
      executedSql.push(query);

      return connection.executeUnprepared(query, params, transformRows);
    },
    executeValues: (query, params) => {
      executedSql.push(query);

      return connection.executeValues(query, params);
    },
    executeValuesUnprepared: (query, params) => {
      executedSql.push(query);

      return connection.executeValuesUnprepared(query, params);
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

const makeTestServer = (
  sqlLayer?: Layer.Layer<SqlClient.SqlClient>,
  wrapStore: (inner: OperationalStoreShape) => OperationalStoreShape = (inner) => inner,
) =>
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
        ? Layer.effect(OperationalStore, Effect.map(OperationalStore, wrapStore)).pipe(
            Layer.provide(OperationalStoreMemory),
          )
        : Layer.mergeAll(
            sqlLayer,
            OperationalStorePostgres.pipe(
              Layer.provide(WriterFenceClaimed),
              Layer.provide(sqlLayer),
            ),
          );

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
  const response = await handler(
    new Request(`${API_URL}/api/auth/sign-up/email`, {
      body: JSON.stringify({ email, name: "Synthetic Owner", password: PASSWORD }),
      headers: { "content-type": "application/json", origin: APP_URL },
      method: "POST",
    }),
  );
  expect(response.status).toBe(200);
  const rawCookie = response.headers.get("set-cookie") ?? "";
  const cookie = rawCookie.split(";")[0] ?? "";
  expect(cookie.length).toBeGreaterThan(0);
  const parsed = Schema.decodeUnknownSync(SignUpBodySchema)(await response.json());

  return { cookie, userId: parsed.user.id };
};

describe("Deferred linkedProviders lookup", () => {
  it.effect(
    "skips Better Auth account queries during cookie auth and loads linkedProviders only on /api/session",
    () =>
      Effect.gen(function* () {
        const server = yield* makeTestServer();
        const { cookie, userId } = yield* Effect.promise(() =>
          signUpWithCookie(server.handler, "linked-defer@peal.example"),
        );
        const { userId: otherUserId } = yield* Effect.promise(() =>
          signUpWithCookie(server.handler, "linked-other@peal.example"),
        );

        yield* server.store.upsertMembership({
          email: "linked-defer@peal.example",
          mfaEnabled: false,
          name: "Synthetic Owner",
          role: "owner",
          userId,
          workspaceId: "ws_linked_defer",
        });

        const context = yield* Effect.promise(() => server.betterAuth.auth.$context);
        yield* Effect.promise(async () => {
          const now = new Date();
          await context.adapter.create({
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
          await context.adapter.create({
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
          await context.adapter.create({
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
          await context.adapter.create({
            data: {
              accountId: "blank-provider-defer",
              createdAt: now,
              providerId: "   ",
              updatedAt: now,
              userId,
            },
            model: "account",
          });
          await context.adapter.create({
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
        const originalFindMany = context.adapter.findMany.bind(context.adapter);
        context.adapter.findMany = (params) => {
          if (params.model === "account") {
            accountFindManyCalls.push({ select: params.select });
          }

          return originalFindMany(params);
        };

        // Normal cookie-authenticated request check via AuthService.resolveHeaders
        const actor = yield* server.auth.resolveHeaders(HttpHeaders.fromInput({ cookie }));
        expect(actor._tag).toBe("Member");
        const accountReadsDuringAuth = accountFindManyCalls.length;

        // Direct getSession check
        const session = yield* server.betterAuth.getSession(new globalThis.Headers({ cookie }));
        expect(session?.userId).toBe(userId);
        const accountReadsDuringGetSession = accountFindManyCalls.length - accountReadsDuringAuth;

        expect(accountReadsDuringAuth).toBe(0);
        expect(accountReadsDuringGetSession).toBe(0);

        // /api/session loads normalized, deduplicated non-credential linkedProviders for this user only
        accountFindManyCalls.length = 0;
        const sessionRes = yield* Effect.promise(() =>
          server.handler(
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
      const server = yield* makeTestServer();
      const { cookie, userId } = yield* Effect.promise(() =>
        signUpWithCookie(server.handler, "linked-fallback@peal.example"),
      );

      const context = yield* Effect.promise(() => server.betterAuth.auth.$context);
      yield* Effect.promise(async () => {
        await context.adapter.create({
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

      const originalFindMany = context.adapter.findMany.bind(context.adapter);
      context.adapter.findMany = (params) => {
        if (params.model === "account") {
          return Promise.reject(new Error("synthetic account read failure"));
        }

        return originalFindMany(params);
      };

      const directExit = yield* Effect.exit(server.betterAuth.listLinkedProviders(userId));
      expect(Exit.isFailure(directExit)).toBe(true);

      const sessionRes = yield* Effect.promise(() =>
        server.handler(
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
        const server = yield* makeTestServer(counting.layer);

        const { cookie, userId } = yield* Effect.promise(() =>
          signUpWithCookie(server.handler, "pg-linked-defer@peal.example"),
        );

        yield* server.store.upsertMembership({
          email: "pg-linked-defer@peal.example",
          mfaEnabled: false,
          name: "Synthetic Owner",
          role: "owner",
          userId,
          workspaceId: "ws_pg_linked_defer",
        });

        const context = yield* Effect.promise(() => server.betterAuth.auth.$context);
        yield* Effect.promise(async () => {
          await context.adapter.create({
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
        const session = yield* server.betterAuth.getSession(new globalThis.Headers({ cookie }));
        expect(session?.userId).toBe(userId);
        const getSessionQueries = [...counting.executedSql];
        expect(
          getSessionQueries.filter((query) => /\bfrom\s+"?account"?\b/iu.test(query)),
        ).toHaveLength(0);
        expect(getSessionQueries).toHaveLength(2);

        // Normal cookie-authenticated check: 3 SQL statements (session + user + member/billing), 0 account queries
        counting.executedSql.length = 0;
        const actor = yield* server.auth.resolveHeaders(HttpHeaders.fromInput({ cookie }));
        expect(actor._tag).toBe("Member");
        const authQueries = [...counting.executedSql];
        const authAccountQueries = authQueries.filter((query) =>
          /\bfrom\s+"?account"?\b/iu.test(query),
        );
        expect(authAccountQueries).toHaveLength(0);
        expect(authQueries).toHaveLength(3);

        // GET /api/session: loads linkedProviders via providerId-only projection
        counting.executedSql.length = 0;
        const sessionRes = yield* Effect.promise(() =>
          server.handler(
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
        const sessionAccountQueries = sessionQueries.filter((query) =>
          /\bfrom\s+"?account"?\b/iu.test(query),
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

const SQL_REASON = "SqlError: SELECT * FROM peal_synthetic: connection refused";

/** A signed-up owner of `ws_outage`, on a server whose store and Better Auth tables can break. */
const makeOutageServer = Effect.gen(function* () {
  const broken = new Set<string>();
  const server = yield* makeTestServer(undefined, (inner) =>
    breakableStore(
      inner,
      (method) => broken.has(method),
      Effect.fail(new OperationalStoreError({ reason: SQL_REASON })),
    ),
  );
  const { cookie, userId } = yield* Effect.promise(() =>
    signUpWithCookie(server.handler, "outage@peal.example"),
  );
  yield* server.store.upsertMembership({
    email: "outage@peal.example",
    mfaEnabled: false,
    name: "Synthetic Owner",
    role: "owner",
    userId,
    workspaceId: "ws_outage",
  });

  const { adapter } = yield* Effect.promise(() => server.betterAuth.auth.$context);
  const brokenModels = new Set<string>();
  const findOne = adapter.findOne.bind(adapter);
  adapter.findOne = (params) =>
    brokenModels.has(params.model) ? Promise.reject(new Error(SQL_REASON)) : findOne(params);

  const request = (
    path: string,
    headers: Readonly<Record<string, string>>,
    body?: string,
    method = body === undefined ? "GET" : "POST",
  ) =>
    Effect.promise(async () => {
      const response = await server.handler(
        new Request(`${API_URL}${path}`, {
          headers: { "content-type": "application/json", origin: APP_URL, ...headers },
          method,
          ...(body === undefined ? {} : { body }),
        }),
      );

      return { headers: response.headers, status: response.status, text: await response.text() };
    });

  return { ...server, broken, brokenModels, cookie, request };
});

describe("a caller Peal can't look up", () => {
  it.live("is asked to try again by /api/session, and is only signed out without a session", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const session = (cookie: string) => server.request("/api/session", { cookie });

      const forged = yield* session("better-auth.session_token=unknown.signature");
      expect(forged.status).toBe(200);
      expect(forged.text).toContain('"authenticated":false');

      server.brokenModels.add("session");
      const unread = yield* session(server.cookie);
      expect(unread.status).toBe(503);
      expect(unread.text).not.toContain("SELECT");
      server.brokenModels.clear();

      server.broken.add("listMembershipsForUser");
      const withoutWorkspaces = yield* session(server.cookie);
      expect(withoutWorkspaces.status).toBe(503);
      expect(withoutWorkspaces.text).not.toContain("SELECT");
      server.broken.clear();

      const recovered = yield* session(server.cookie);
      expect(recovered.status).toBe(200);
      expect(recovered.text).toContain("ws_outage");
    }).pipe(Effect.scoped),
  );

  it.live("is signed out once their session has expired", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const { adapter } = yield* Effect.promise(() => server.betterAuth.auth.$context);
      yield* Effect.promise(() =>
        adapter.updateMany({
          model: "session",
          update: { expiresAt: new Date(0) },
          where: [{ field: "userId", operator: "ne", value: "nobody" }],
        }),
      );

      const response = yield* server.request("/api/session", { cookie: server.cookie });
      expect(response.status).toBe(200);
      expect(response.text).toContain('"authenticated":false');
    }).pipe(Effect.scoped),
  );

  it.live("gets a retryable answer on REST, RPC and MCP instead of a refusal", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const key = { authorization: "Bearer peal_sk_synthetic_unread" };
      const rpc = `${JSON.stringify({
        _tag: "Request",
        headers: [],
        id: "1",
        payload: { key: "ws_outage" },
        tag: "WorkspaceMembers.get",
      })}\n`;
      const initialize = JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "initialize",
        params: {
          capabilities: {},
          clientInfo: { name: "synthetic", version: "1" },
          protocolVersion: "2025-06-18",
        },
      });

      // The same key is refused while the store works: it doesn't know it.
      expect((yield* server.request("/v1/profiles", key)).status).toBe(401);
      expect((yield* server.request("/v1/WorkspaceMembers/ws_outage", key)).status).toBe(401);
      expect((yield* server.request("/rpc", key, rpc)).text).toContain("NotSignedIn");
      const refused = yield* server.request("/api/mcp", key, initialize);
      expect(refused.status).toBe(401);
      expect(refused.headers.get("www-authenticate")).toContain("Bearer");

      server.broken.add("resolveApiKeyAuthContext");
      const rest = yield* server.request("/v1/profiles", key);
      expect(rest.status).toBe(503);
      expect(rest.text).toContain('"code":"UPSTREAM_UNAVAILABLE"');
      expect(rest.text).toContain('"retryable":true');

      const domain = yield* server.request("/v1/WorkspaceMembers/ws_outage", key);
      expect(domain.status).toBe(503);
      expect(domain.text).toContain("SignInCheckUnavailable");

      const overRpc = yield* server.request("/rpc", key, rpc);
      expect(overRpc.text).toContain("SignInCheckUnavailable");
      expect(overRpc.text).not.toContain("NotSignedIn");

      const mcp = yield* server.request("/api/mcp", key, initialize);
      expect(mcp.status).toBe(503);
      expect(mcp.headers.get("www-authenticate")).toBeNull();

      for (const { text } of [rest, domain, overRpc, mcp]) {
        expect(text).not.toContain("SELECT");
      }
    }).pipe(Effect.scoped),
  );

  it.live("is never taken for a person without a workspace, or for a stranger", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const answerTo = (headers: Readonly<Record<string, string>>) =>
        server.auth.resolveHeaders(HttpHeaders.fromInput(headers)).pipe(
          Effect.result,
          Effect.map((outcome) =>
            Result.isFailure(outcome) ? outcome.failure._tag : outcome.success._tag,
          ),
        );

      const member = yield* answerTo({ cookie: server.cookie });
      expect(member).toBe("Member");

      server.broken.add("resolveMemberAuthContext");
      const withoutMembership = yield* answerTo({ cookie: server.cookie });
      expect(withoutMembership).toBe("SignInCheckUnavailable");
      server.broken.clear();

      server.brokenModels.add("session");
      const withoutSession = yield* answerTo({ cookie: server.cookie });
      expect(withoutSession).toBe("SignInCheckUnavailable");
      server.brokenModels.clear();

      const oauth = { authorization: "Bearer opaque_synthetic_token" };
      const unknownToken = yield* answerTo(oauth);
      expect(unknownToken).toBe("NotSignedIn");
      server.brokenModels.add("oauthAccessToken");
      const unreadToken = yield* answerTo(oauth);
      expect(unreadToken).toBe("SignInCheckUnavailable");
      server.brokenModels.clear();

      const link = { "x-peal-review-token": "rev_synthetic_unread" };
      const unknownLink = yield* answerTo(link);
      expect(unknownLink).toBe("NotSignedIn");
      server.broken.add("findVisitorTokenByHash");
      const unreadLink = yield* answerTo(link);
      expect(unreadLink).toBe("SignInCheckUnavailable");
    }).pipe(Effect.scoped),
  );

  it.live("is told apart from a forged signed token when the signing keys can't be read", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const encode = (value: Schema.Json) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");
      const forged = [
        encode({ alg: "EdDSA", kid: "unknown", typ: "JWT" }),
        encode({ sub: "usr_forged" }),
        Buffer.from("synthetic signature").toString("base64url"),
      ].join(".");
      const { adapter } = yield* Effect.promise(() => server.betterAuth.auth.$context);
      const findMany = adapter.findMany.bind(adapter);
      let keysBroken = true;
      adapter.findMany = (params) =>
        keysBroken && params.model === "jwks"
          ? Promise.reject(new Error(SQL_REASON))
          : findMany(params);

      const unread = yield* server.betterAuth.verifyOAuthBearer(forged).pipe(Effect.flip);
      expect(unread._tag).toBe("CredentialReadError");

      keysBroken = false;
      const refused = yield* server.betterAuth.verifyOAuthBearer(forged);
      expect(refused.active).toBe(false);
    }).pipe(Effect.scoped),
  );
});

describe("a directory's token that can't be looked up", () => {
  it.live("is asked for again, and only an unknown one is refused", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const list = server.request("/api/auth/scim/v2/Users", {
        authorization: "Bearer peal_scim_synthetic_unread",
      });

      server.broken.add("findScimByTokenHash");
      const unread = yield* list;
      expect(unread.status).toBe(503);
      expect(unread.headers.get("www-authenticate")).toBeNull();
      expect(unread.headers.get("content-type")).toContain("application/scim+json");
      expect(JSON.parse(unread.text)).toEqual({
        detail: "Peal couldn't check this token. Try again in a moment.",
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        status: "503",
      });
      server.broken.clear();

      const unknown = yield* list;
      expect(unknown.status).toBe(401);
      expect(unknown.headers.get("www-authenticate")).toContain("SCIM");
      expect(unknown.text).toContain("Invalid SCIM bearer token");
    }).pipe(Effect.scoped),
  );
});

describe("the enterprise settings of a workspace", () => {
  it.live("fail as a whole when one of their reads fails, instead of showing it as empty", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const state = server.request("/api/enterprise/ws_outage/state", { cookie: server.cookie });
      expect((yield* state).status).toBe(200);

      for (const read of [
        "getSamlConfig",
        "getScimConfig",
        "getWorkspaceBilling",
        "listApiKeys",
        "listAuditEvents",
        "listDeveloperLogs",
        "listOAuthApps",
        "listWorkspaceMembers",
      ]) {
        server.broken.add(read);
        const response = yield* state;
        expect({ read, status: response.status }).toEqual({ read, status: 503 });
        expect(response.text).not.toContain("SELECT");
        server.broken.clear();
      }
    }).pipe(Effect.scoped),
  );
});

describe("workspace settings and files that can't be read or saved", () => {
  const settings = "/api/enterprise/ws_outage";
  const newKey = JSON.stringify({ name: "Synthetic key", scopes: ["workspace:read"] });
  const newApp = JSON.stringify({
    name: "Synthetic app",
    redirectUri: "https://app.synthetic.example/callback",
    scopes: ["workspace:read"],
  });
  const saml = JSON.stringify({ enabled: false });
  const scim = JSON.stringify({ enabled: false });
  const upload = JSON.stringify({
    byteSize: 100,
    filename: "a.png",
    mimeType: "image/png",
    workspaceId: "ws_outage",
  });
  const calls: readonly (readonly [broken: string, method: string, path: string, body?: string])[] =
    [
      ["getSamlConfig", "PUT", `${settings}/saml`, saml],
      ["upsertSamlConfig", "PUT", `${settings}/saml`, saml],
      ["getSamlConfig", "POST", `${settings}/saml/verify-domain`],
      ["getSamlConfig", "POST", `${settings}/scim/toggle`, JSON.stringify({ enabled: true })],
      ["getScimConfig", "POST", `${settings}/scim/toggle`, scim],
      ["upsertScimConfig", "POST", `${settings}/scim/toggle`, scim],
      ["getSamlConfig", "POST", `${settings}/scim/rotate-token`],
      ["createOAuthApp", "POST", `${settings}/oauth-apps`, newApp],
      ["listOAuthApps", "POST", `${settings}/oauth-apps/oapp_unread/revoke`],
      ["listOAuthApps", "DELETE", `${settings}/oauth-apps/oapp_unread`],
      ["saveApiKey", "POST", `${settings}/api-keys`, newKey],
      ["listApiKeys", "DELETE", `${settings}/api-keys/key_unread`],
      ["listMediaAssets", "GET", "/api/media/ws_outage"],
      ["listMediaAssetsByIds", "GET", "/api/media/ws_outage?ids=med_unread"],
      ["getMediaAsset", "GET", "/api/media/view/ws_outage/med_unread"],
      ["saveMediaAsset", "POST", "/api/media/presign", upload],
    ];

  it.live("are answered with a retryable 503 that tells nothing about the store", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;

      for (const [method, verb, path, body] of calls) {
        server.broken.add(method);
        const response = yield* server.request(path, { cookie: server.cookie }, body, verb);
        server.broken.clear();
        expect({ method, path, status: response.status }).toEqual({ method, path, status: 503 });
        expect(response.text).toContain("Try again in a moment.");
        expect(response.text).not.toContain("SELECT");
      }

      // The same requests are answered for what they are once the store works.
      const statuses = yield* Effect.forEach(
        [
          server.request(
            `${settings}/api-keys/key_unread`,
            { cookie: server.cookie },
            undefined,
            "DELETE",
          ),
          server.request(`${settings}/api-keys`, { cookie: server.cookie }, newKey),
          server.request("/api/media/view/ws_outage/med_unread", { cookie: server.cookie }),
        ],
        Effect.map(({ status }) => status),
        { concurrency: 1 },
      );
      expect(statuses).toEqual([404, 201, 404]);
    }).pipe(Effect.scoped),
  );

  it.live("don't tell why Better Auth couldn't list or remove a connected app", () =>
    Effect.gen(function* () {
      const server = yield* makeOutageServer;
      const { adapter } = yield* Effect.promise(() => server.betterAuth.auth.$context);
      adapter.findMany = () => Promise.reject(new Error(SQL_REASON));
      server.brokenModels.add("oauthConsent");

      const answers = [
        yield* server.request(`${settings}/oauth-grants`, { cookie: server.cookie }),
        yield* server.request(
          `${settings}/oauth-grants/grant_unread`,
          { cookie: server.cookie },
          undefined,
          "DELETE",
        ),
      ];
      for (const { status, text } of answers) {
        expect(status).toBe(503);
        expect(text).not.toContain("SELECT");
      }
    }).pipe(Effect.scoped),
  );
});
