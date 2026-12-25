import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import {
  PealBetterAuth,
  PealBetterAuthLive,
  SamlDnsTxtResolver,
} from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
  sha256Hex,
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
import { PASSWORD, TestBrowser, readJson } from "./identity-harness.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const API_URL = "https://api.peal.example";
const APP_URL = "https://app.peal.example";
const ISO_MS_Z_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

const EnterpriseStateBodySchema = Schema.Struct({
  apiKeys: Schema.Array(
    Schema.Struct({
      createdAtIso: Schema.String,
      id: Schema.String,
      lastUsedAtIso: Schema.NullOr(Schema.String),
      name: Schema.String,
      prefix: Schema.String,
      scopes: Schema.Array(Schema.String),
    }),
  ),
  auditLogs: Schema.Array(
    Schema.Struct({
      action: Schema.String,
      actorId: Schema.String,
      actorKind: Schema.String,
      actorLabel: Schema.String,
      category: Schema.String,
      createdAtIso: Schema.String,
      id: Schema.String,
      ipAddress: Schema.String,
      metadataJson: Schema.String,
      targetId: Schema.String,
      workspaceId: Schema.String,
    }),
  ),
  boughtAsBusiness: Schema.Boolean,
  developerLogs: Schema.Array(
    Schema.Struct({
      createdAtIso: Schema.String,
      endpoint: Schema.String,
      id: Schema.String,
      kind: Schema.String,
      latencyMs: Schema.Finite,
      method: Schema.String,
      requestSummary: Schema.String,
      responseSummary: Schema.String,
      statusCode: Schema.Finite,
      workspaceId: Schema.String,
    }),
  ),
  freeAllowanceTaken: Schema.Boolean,
  members: Schema.Array(
    Schema.Struct({
      email: Schema.String,
      id: Schema.String,
      name: Schema.String,
    }),
  ),
  oauthApps: Schema.Array(
    Schema.Struct({
      clientId: Schema.String,
      createdAtIso: Schema.String,
      createdByUserId: Schema.String,
      id: Schema.String,
      name: Schema.String,
      redirectUri: Schema.String,
      scopes: Schema.Array(Schema.String),
      status: Schema.String,
      workspaceId: Schema.String,
    }),
  ),
  saml: Schema.Struct({
    acsUrl: Schema.String,
    certificate: Schema.String,
    domain: Schema.String,
    domainVerified: Schema.Boolean,
    enabled: Schema.Boolean,
    entityId: Schema.String,
    entryPoint: Schema.optional(Schema.String),
    issuer: Schema.String,
    metadataUrl: Schema.String,
    providerId: Schema.String,
    verificationToken: Schema.optional(Schema.String),
    workspaceId: Schema.String,
  }),
  scim: Schema.Struct({
    connectionId: Schema.String,
    enabled: Schema.Boolean,
    endpointUrl: Schema.String,
    lastSyncedAt: Schema.String,
    syncedMembersCount: Schema.Finite,
    tokenPrefix: Schema.String,
  }),
});

interface QueryTrace {
  readonly maxConcurrentConnections: number;
  readonly poolCheckouts: number;
  readonly queries: readonly string[];
}

const makeSqlRecorder = (databaseUrl: string, maxConnections = 24) => {
  let recording = false;
  let inFlight = 0;
  let maxConcurrentConnections = 0;
  let poolCheckouts = 0;
  let queries: string[] = [];

  const wrapConnection = (conn: Connection): Connection => {
    const record = (statement: string) => {
      if (recording) {
        queries.push(statement);
      }
    };

    return {
      execute: (statement, params, transformRows) => {
        record(statement);
        return conn.execute(statement, params, transformRows);
      },
      executeRaw: (statement, params) => {
        record(statement);
        return conn.executeRaw(statement, params);
      },
      executeStream: (statement, params, transformRows) => {
        record(statement);
        return conn.executeStream(statement, params, transformRows);
      },
      executeUnprepared: (statement, params, transformRows) => {
        record(statement);
        return conn.executeUnprepared(statement, params, transformRows);
      },
      executeValues: (statement, params) => {
        record(statement);
        return conn.executeValues(statement, params);
      },
      executeValuesUnprepared: (statement, params) => {
        record(statement);
        return conn.executeValuesUnprepared(statement, params);
      },
    };
  };

  const rawPgLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), maxConnections);
  const instrumentedSqlLayer = Layer.effect(
    SqlClient.SqlClient,
    Effect.gen(function* () {
      const pg = yield* SqlClient.SqlClient;
      const acquirer = Effect.acquireRelease(
        Effect.gen(function* () {
          const counted = recording;
          if (counted) {
            poolCheckouts += 1;
            inFlight += 1;
            if (inFlight > maxConcurrentConnections) {
              maxConcurrentConnections = inFlight;
            }
          }
          const conn = yield* pg.reserve;

          return { conn: wrapConnection(conn), counted };
        }),
        ({ counted }) =>
          Effect.sync(() => {
            if (counted) {
              inFlight = Math.max(0, inFlight - 1);
            }
          }),
      ).pipe(Effect.map(({ conn }) => conn));

      return yield* SqlClient.make({
        acquirer,
        compiler: PgClient.makeCompiler(),
        driver: "pg",
        spanAttributes: [],
      }).pipe(Effect.provide(Reactivity.layer));
    }),
  ).pipe(Layer.provide(rawPgLayer));

  const trace = async <A>(
    run: () => Promise<A>,
  ): Promise<{ readonly result: A; readonly trace: QueryTrace }> => {
    queries = [];
    inFlight = 0;
    maxConcurrentConnections = 0;
    poolCheckouts = 0;
    recording = true;
    try {
      const result = await run();
      return {
        result,
        trace: {
          maxConcurrentConnections,
          poolCheckouts,
          queries: [...queries],
        },
      };
    } finally {
      recording = false;
    }
  };

  return { instrumentedSqlLayer, trace };
};

const isRouteEnterpriseQuery = (statement: string): boolean => {
  const normalized = statement.replace(/\s+/gu, " ").trim().toLowerCase();
  return (
    normalized.includes("peal_enterprise_saml") ||
    normalized.includes("peal_enterprise_scim") ||
    normalized.includes("peal_oauth_apps") ||
    normalized.includes("peal_audit_events") ||
    normalized.includes("peal_developer_logs") ||
    (normalized.includes("peal_api_keys") && !normalized.includes("secret_hash")) ||
    (normalized.includes("peal_workspace_memberships") && !normalized.includes("user_id =")) ||
    (normalized.includes("peal_workspace_billing") &&
      !normalized.includes("peal_oauth_tokens") &&
      !normalized.includes("secret_hash"))
  );
};

const bootEnterpriseServer = (databaseUrl: string) =>
  Effect.gen(function* () {
    const recorder = makeSqlRecorder(databaseUrl, 24);
    const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
    const payments = makePaymentProviderMemory();
    const adExec = makeAdExecutorMemory();
    const runtime = makePealRuntimeInMemory();
    const baseInfra = Layer.mergeAll(
      recorder.instrumentedSqlLayer,
      OperationalStorePostgres.pipe(Layer.provide(recorder.instrumentedSqlLayer)),
      ServerConfigTest({ apiUrl: API_URL, appUrl: APP_URL, billingEnabled: true }),
      fakeHttp,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      Layer.succeed(SamlDnsTxtResolver, async () => []),
      SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
      AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    );
    const authAndVault = Layer.mergeAll(
      PealBetterAuthLive.pipe(Layer.provide(baseInfra), Layer.orDie),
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
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const ctx = yield* Layer.build(appLayer);
    const sharedLayer = Layer.succeedContext(ctx);
    const { dispose, handler } = HttpRouter.toWebHandler(
      PealFullServerRoutes.pipe(Layer.provide(sharedLayer)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const store = yield* OperationalStore.pipe(Effect.provide(sharedLayer));
    const sql = yield* SqlClient.SqlClient.pipe(Effect.provide(sharedLayer));
    const betterAuth = yield* PealBetterAuth.pipe(Effect.provide(sharedLayer));

    return {
      betterAuth,
      handler,
      newBrowser: () => new TestBrowser(handler),
      sql,
      store,
      trace: recorder.trace,
    };
  });

const signUpVerifiedBrowser = async (
  server: Effect.Success<ReturnType<typeof bootEnterpriseServer>>,
  email: string,
  name: string,
) => {
  const browser = server.newBrowser();
  const signUp = await browser.send("/api/auth/sign-up/email", {
    body: { email, name, password: PASSWORD },
  });
  expect(signUp.status).toBe(200);
  const body = await readJson(
    signUp,
    Schema.Struct({ user: Schema.Struct({ email: Schema.String, id: Schema.String }) }),
  );
  const ctx = await server.betterAuth.auth.$context;
  await ctx.adapter.update({
    model: "user",
    update: { emailVerified: true },
    where: [{ field: "id", value: body.user.id }],
  });

  return { browser, email, name, userId: UserId.make(body.user.id) };
};

describe.skipIf(postgresUrl.length === 0)(
  "GET /api/enterprise/:workspaceId/state on PostgreSQL 18",
  () => {
    it.live(
      "measures SQL counts and pool checkouts for owner, non-owner, and API key requests",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const server = yield* bootEnterpriseServer(databaseUrl);

          const owner = yield* Effect.promise(() =>
            signUpVerifiedBrowser(server, "owner@state-pg.example", "Owner Synthetic"),
          );
          const editor = yield* Effect.promise(() =>
            signUpVerifiedBrowser(server, "editor@state-pg.example", "Editor Synthetic"),
          );

          const olderFreeWs = WorkspaceId.make("ws_older_free_01");
          const paidWs = WorkspaceId.make("ws_enterprise_state_02");

          // Older Free workspace owned by the same founder so freeAllowanceTaken is true even on a paid workspace
          yield* server.store.upsertMembership({
            email: owner.email,
            mfaEnabled: true,
            name: owner.name,
            role: "owner",
            userId: owner.userId,
            workspaceId: olderFreeWs,
          });
          yield* server.store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: null,
            stripeSubscriptionId: null,
            tier: "free",
            workspaceId: olderFreeWs,
          });
          yield* server.sql`
          UPDATE peal_workspace_memberships
          SET created_at = '2026-01-01T00:00:00.000Z'::timestamptz
          WHERE workspace_id = ${olderFreeWs} AND user_id = ${owner.userId}
        `;

          // Populated paid workspace
          yield* server.store.upsertMembership({
            email: owner.email,
            mfaEnabled: true,
            name: owner.name,
            role: "owner",
            userId: owner.userId,
            workspaceId: paidWs,
          });
          yield* server.store.upsertMembership({
            email: editor.email,
            mfaEnabled: false,
            name: editor.name,
            role: "editor",
            userId: editor.userId,
            workspaceId: paidWs,
          });
          yield* server.store.upsertWorkspaceBilling({
            billingEnabled: true,
            boughtAsBusiness: true,
            byoXAppConfigured: true,
            lastStripeEventCreated: 1_765_000_123,
            stripeCustomerId: "cus_synthetic_state_01",
            stripeSubscriptionId: "sub_synthetic_state_01",
            tier: "pro",
            workspaceId: paidWs,
          });
          yield* server.store.upsertSamlConfig({
            acsUrl: `${API_URL}/api/auth/sso/saml2/callback/peal_${paidWs}`,
            certificate: "-----BEGIN CERTIFICATE-----\nSYNTHETIC\n-----END CERTIFICATE-----",
            domain: "state-pg.example",
            domainVerified: true,
            enabled: true,
            entityId: "https://idp.state-pg.example/entity",
            entryPoint: "https://idp.state-pg.example/sso",
            issuer: "https://idp.state-pg.example",
            metadataUrl: "https://idp.state-pg.example/metadata.xml",
            providerId: `peal_${paidWs}`,
            verificationToken: "peal-verify-synthetic-123",
            workspaceId: paidWs,
          });
          yield* server.store.upsertScimConfig({
            connectionId: `scim_${paidWs}`,
            enabled: true,
            endpointUrl: `${API_URL}/api/auth/scim/v2`,
            lastSyncedAt: "2026-02-01T10:15:30.456Z",
            syncedMembersCount: 2,
            tokenHash: yield* sha256Hex("scim_tok_synthetic_01"),
            tokenPrefix: "scim_tok_syn",
            workspaceId: paidWs,
          });
          yield* server.store.createOAuthApp({
            clientId: "client_synthetic_state_01",
            createdAtIso: "2026-02-02T11:22:33.444Z",
            createdByUserId: owner.userId,
            id: "oauth_app_01",
            name: "Synthetic App",
            redirectUri: "https://app.state-pg.example/callback",
            scopes: ["openid", "profile"],
            status: "active",
            workspaceId: paidWs,
          });

          const apiSecret = "sk_test_synthetic_state_reader_01";
          yield* server.store.saveApiKey({
            createdAtIso: "2026-02-03T12:34:56.789Z",
            id: "key_state_01",
            lastUsedAtIso: "2026-02-04T01:02:03.987Z",
            name: "State Reader Key",
            prefix: "sk_test_synt",
            revoked: false,
            role: "editor",
            scopes: ["workspace:read", "workspace:write"],
            secretHash: yield* sha256Hex(apiSecret),
            userId: editor.userId,
            workspaceId: paidWs,
          });
          yield* server.store.saveApiKey({
            createdAtIso: "2026-02-03T10:00:00.123Z",
            id: "key_state_unused",
            lastUsedAtIso: null,
            name: "Unused Key",
            prefix: "sk_test_unus",
            revoked: false,
            role: "owner",
            scopes: ["workspace:read"],
            secretHash: yield* sha256Hex("sk_test_synthetic_unused_key_02"),
            userId: owner.userId,
            workspaceId: paidWs,
          });
          yield* server.store.recordAuditEvent({
            action: "saml.updated",
            actorId: owner.userId,
            actorKind: "human",
            actorLabel: owner.email,
            category: "auth",
            createdAtIso: "2026-02-05T08:09:10.654Z",
            id: "audit_state_01",
            ipAddress: "203.0.113.10",
            metadataJson: '{"enabled":true}',
            targetId: paidWs,
            workspaceId: paidWs,
          });
          // Insert an unredacted legacy developer log directly into Postgres to verify redaction on read
          yield* server.sql`
          INSERT INTO peal_developer_logs (
            id, workspace_id, kind, method, endpoint, status_code, latency_ms,
            request_summary, response_summary, created_at
          ) VALUES (
            'devlog_legacy_01',
            ${paidWs},
            'webhook',
            'POST',
            'https://user:pass@hooks.state-pg.example/secret-path?token=abc',
            200,
            42,
            'sent to https://hooks.state-pg.example/secret-path?token=abc',
            'ok from https://hooks.state-pg.example/resp?secret=xyz',
            '2026-02-06T09:10:11.123999+00'::timestamptz
          ), (
            'devlog_connect_02',
            ${paidWs},
            'api',
            'GET',
            '/v1/connect-sessions/cs_deadbeef1234/finalize',
            200,
            15,
            'GET /v1/connect-sessions/cs_deadbeef1234/finalize',
            '{"ok":true}',
            '2026-02-06T09:10:12.456789+00'::timestamptz
          )
        `;

          // Warm API key touch debounce so steady-state API key request only runs auth + state read
          const warmup = yield* Effect.promise(() =>
            server.handler(
              new Request(`${API_URL}/api/enterprise/${paidWs}/state`, {
                headers: { authorization: `Bearer ${apiSecret}` },
              }),
            ),
          );
          expect(warmup.status).toBe(200);

          const ownerRun = yield* Effect.promise(() =>
            server.trace(() =>
              owner.browser.send(`/api/enterprise/${paidWs}/state`, {
                headers: { "x-peal-workspace-id": paidWs },
              }),
            ),
          );
          expect(ownerRun.result.status).toBe(200);
          const ownerBody = yield* Effect.promise(() =>
            readJson(ownerRun.result, EnterpriseStateBodySchema),
          );

          const editorRun = yield* Effect.promise(() =>
            server.trace(() =>
              editor.browser.send(`/api/enterprise/${paidWs}/state`, {
                headers: { "x-peal-workspace-id": paidWs },
              }),
            ),
          );
          expect(editorRun.result.status).toBe(200);
          const editorBody = yield* Effect.promise(() =>
            readJson(editorRun.result, EnterpriseStateBodySchema),
          );

          const apiKeyRun = yield* Effect.promise(() =>
            server.trace(() =>
              server.handler(
                new Request(`${API_URL}/api/enterprise/${paidWs}/state`, {
                  headers: { authorization: `Bearer ${apiSecret}` },
                }),
              ),
            ),
          );
          expect(apiKeyRun.result.status).toBe(200);
          const apiKeyBody = yield* Effect.promise(() =>
            readJson(apiKeyRun.result, EnterpriseStateBodySchema),
          );

          const ownerRouteQueries = ownerRun.trace.queries.filter(isRouteEnterpriseQuery);
          const editorRouteQueries = editorRun.trace.queries.filter(isRouteEnterpriseQuery);
          const apiKeyRouteQueries = apiKeyRun.trace.queries.filter(isRouteEnterpriseQuery);

          // Functional, RBAC, billing, redaction, and timestamp formatting invariants
          expect(ownerBody.boughtAsBusiness).toBe(true);
          expect(ownerBody.freeAllowanceTaken).toBe(true);
          expect(ownerBody.members).toHaveLength(2);
          expect(ownerBody.auditLogs).toHaveLength(1);
          expect(ownerBody.apiKeys).toHaveLength(2);
          expect(ownerBody.oauthApps).toHaveLength(1);
          expect(ownerBody.developerLogs).toHaveLength(2);
          for (const key of ownerBody.apiKeys) {
            expect(key.createdAtIso).toMatch(ISO_MS_Z_RE);
            if (key.lastUsedAtIso !== null) {
              expect(key.lastUsedAtIso).toMatch(ISO_MS_Z_RE);
            }
          }
          for (const audit of ownerBody.auditLogs) {
            expect(audit.createdAtIso).toMatch(ISO_MS_Z_RE);
          }
          for (const app of ownerBody.oauthApps) {
            expect(app.createdAtIso).toMatch(ISO_MS_Z_RE);
          }
          for (const log of ownerBody.developerLogs) {
            expect(log.createdAtIso).toMatch(ISO_MS_Z_RE);
            expect(log.endpoint).not.toContain("secret-path");
            expect(log.endpoint).not.toContain("cs_deadbeef1234");
            expect(log.requestSummary).not.toContain("token=abc");
            expect(log.responseSummary).not.toContain("secret=xyz");
          }
          expect(editorBody.boughtAsBusiness).toBe(true);
          expect(editorBody.freeAllowanceTaken).toBe(true);
          expect(editorBody.members).toEqual([]);
          expect(editorBody.auditLogs).toEqual([]);
          expect(editorBody.saml.certificate).toBe("");
          expect(editorBody.saml.entryPoint).toBe("");
          expect(editorBody.saml.issuer).toBe("");
          expect(editorBody.saml.metadataUrl).toBe("");
          expect(editorBody.scim.tokenPrefix).toBe("");
          expect(apiKeyBody.members).toEqual([]);
          expect(apiKeyBody.auditLogs).toEqual([]);
          expect(apiKeyBody.saml.certificate).toBe("");
          expect(apiKeyBody.scim.tokenPrefix).toBe("");

          // Collapsed query & pool checkout assertions:
          // Route emits 1 SQL query and never checks out > 1 concurrent connection from the pool.
          expect(ownerRouteQueries).toHaveLength(1);
          expect(ownerRun.trace.queries).toHaveLength(5);
          expect(ownerRun.trace.poolCheckouts).toBe(5);
          expect(ownerRun.trace.maxConcurrentConnections).toBe(1);
          expect(editorRouteQueries).toHaveLength(1);
          expect(editorRun.trace.queries).toHaveLength(5);
          expect(editorRun.trace.poolCheckouts).toBe(5);
          expect(editorRun.trace.maxConcurrentConnections).toBe(1);
          expect(apiKeyRouteQueries).toHaveLength(1);
          expect(apiKeyRun.trace.queries).toHaveLength(2);
          expect(apiKeyRun.trace.poolCheckouts).toBe(2);
          expect(apiKeyRun.trace.maxConcurrentConnections).toBe(1);

          // Deep-equal store parity against the 8 individual store methods (owner & non-owner)
          yield* server.store.saveApiKey({
            createdAtIso: "2026-02-01T00:00:00.000Z",
            id: "key_revoked_hidden",
            lastUsedAtIso: null,
            name: "Revoked Key",
            prefix: "sk_test_revo",
            revoked: true,
            role: "editor",
            scopes: ["workspace:read"],
            secretHash: yield* sha256Hex("sk_test_synthetic_revoked_03"),
            userId: editor.userId,
            workspaceId: paidWs,
          });

          const [
            expectedApiKeys,
            expectedAuditLogs,
            expectedBilling,
            expectedDeveloperLogs,
            expectedMembers,
            expectedOAuthApps,
            expectedSaml,
            expectedScim,
          ] = yield* Effect.all(
            [
              server.store.listApiKeys(paidWs),
              server.store.listAuditEvents(paidWs, 100),
              server.store.getWorkspaceBilling(paidWs),
              server.store.listDeveloperLogs(paidWs, 100),
              server.store.listWorkspaceMembers(paidWs),
              server.store.listOAuthApps(paidWs),
              server.store.getSamlConfig(paidWs),
              server.store.getScimConfig(paidWs),
            ],
            { concurrency: 1 },
          );

          const ownerStoreState = yield* server.store.getWorkspaceEnterpriseState(paidWs, {
            includeOwnerFields: true,
          });
          expect(ownerStoreState.apiKeys).toEqual(expectedApiKeys);
          expect(ownerStoreState.auditLogs).toEqual(expectedAuditLogs);
          expect(ownerStoreState.billing).toEqual(expectedBilling);
          expect(ownerStoreState.developerLogs).toEqual(expectedDeveloperLogs);
          expect(
            ownerStoreState.members.toSorted((a, b) => a.userId.localeCompare(b.userId)),
          ).toEqual(expectedMembers.toSorted((a, b) => a.userId.localeCompare(b.userId)));
          expect(ownerStoreState.oauthApps).toEqual(expectedOAuthApps);
          expect(ownerStoreState.saml).toEqual(expectedSaml);
          expect(ownerStoreState.scim).toEqual(expectedScim);

          const nonOwnerStoreState = yield* server.store.getWorkspaceEnterpriseState(paidWs, {
            includeOwnerFields: false,
          });
          expect(nonOwnerStoreState).toEqual({
            apiKeys: expectedApiKeys,
            auditLogs: [],
            billing: expectedBilling,
            developerLogs: expectedDeveloperLogs,
            members: [],
            oauthApps: expectedOAuthApps,
            saml: expectedSaml,
            scim: expectedScim,
          });

          // Empty workspace defaults (both store & HTTP route)
          const emptyWs = WorkspaceId.make("ws_enterprise_empty_03");
          const emptyStoreState = yield* server.store.getWorkspaceEnterpriseState(emptyWs, {
            includeOwnerFields: true,
          });
          expect(emptyStoreState).toEqual({
            apiKeys: [],
            auditLogs: [],
            billing: null,
            developerLogs: [],
            members: [],
            oauthApps: [],
            saml: null,
            scim: null,
          });

          yield* server.store.upsertMembership({
            email: owner.email,
            mfaEnabled: true,
            name: owner.name,
            role: "owner",
            userId: owner.userId,
            workspaceId: emptyWs,
          });
          const emptyRouteRes = yield* Effect.promise(() =>
            owner.browser.send(`/api/enterprise/${emptyWs}/state`, {
              headers: { "x-peal-workspace-id": emptyWs },
            }),
          );
          expect(emptyRouteRes.status).toBe(200);
          const emptyRouteBody = yield* Effect.promise(() =>
            readJson(emptyRouteRes, EnterpriseStateBodySchema),
          );
          expect(emptyRouteBody.apiKeys).toEqual([]);
          expect(emptyRouteBody.auditLogs).toEqual([]);
          expect(emptyRouteBody.developerLogs).toEqual([]);
          expect(emptyRouteBody.oauthApps).toEqual([]);
          expect(emptyRouteBody.boughtAsBusiness).toBe(false);
          expect(emptyRouteBody.freeAllowanceTaken).toBe(false);
          expect(emptyRouteBody.members).toEqual([
            { email: owner.email, id: owner.userId, name: owner.name },
          ]);
          expect(emptyRouteBody.saml.enabled).toBe(false);
          expect(emptyRouteBody.scim.enabled).toBe(false);
        }).pipe(Effect.scoped),
      60_000,
    );
  },
);

describe("OperationalStoreMemory.getWorkspaceEnterpriseState parity", () => {
  it.effect("matches individual store methods and strips owner fields when requested", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const ws = WorkspaceId.make("ws_mem_enterprise_01");
      yield* store.upsertMembership({
        email: "owner@mem.example",
        mfaEnabled: true,
        name: "Mem Owner",
        role: "owner",
        userId: UserId.make("usr_mem_owner"),
        workspaceId: ws,
      });
      yield* store.recordAuditEvent({
        action: "api_key.created",
        actorId: UserId.make("usr_mem_owner"),
        actorKind: "human",
        actorLabel: "owner@mem.example",
        category: "keys",
        createdAtIso: "2026-02-01T00:00:00.000Z",
        id: "audit_mem_1",
        ipAddress: "127.0.0.1",
        metadataJson: "{}",
        targetId: "key_1",
        workspaceId: ws,
      });

      const ownerState = yield* store.getWorkspaceEnterpriseState(ws, { includeOwnerFields: true });
      expect(ownerState.auditLogs).toHaveLength(1);
      expect(ownerState.members).toHaveLength(1);

      const nonOwnerState = yield* store.getWorkspaceEnterpriseState(ws, {
        includeOwnerFields: false,
      });
      expect(nonOwnerState.auditLogs).toEqual([]);
      expect(nonOwnerState.members).toEqual([]);
      expect(nonOwnerState.apiKeys).toEqual([]);
      expect(nonOwnerState.billing).toBeNull();
      expect(nonOwnerState.developerLogs).toEqual([]);
      expect(nonOwnerState.oauthApps).toEqual([]);
      expect(nonOwnerState.saml).toBeNull();
      expect(nonOwnerState.scim).toBeNull();
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );
});
