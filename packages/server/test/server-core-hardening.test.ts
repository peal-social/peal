import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ChangePlanTier,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  ErasureDeliveryFailed,
  Forbidden,
  InitializeBilling,
  PealApi,
  SchedulePost,
  StripeId,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import {
  EnterpriseAuthError,
  PealBetterAuth,
  PealBetterAuthLive,
} from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive, encryptSecret } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import {
  ServerConfigTest,
  makeTestServerConfig,
  validateServerConfigSecrets,
} from "../src/config/ServerConfig.ts";
import {
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  MediaStorage,
  MediaStorageError,
  MediaStorageLive,
  MediaStorageMemory,
} from "../src/media/MediaStorage.ts";
import {
  PublicHttp,
  PublicHttpFake,
  PublicHttpLive,
  resolveAndValidateOutboundUrl,
} from "../src/outbound/PublicHttp.ts";
import {
  PealRuntimePostgres,
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { invalidatePostgresObjectCacheForWorkspace } from "../src/runtime/PostgresClusterRuntime.ts";
import {
  ErasureNotifierLive,
  PostHogService,
  PostHogServiceMemory,
} from "../src/telemetry/PostHogService.ts";
import { eraseWorkspaceCascade, runErasureOnce } from "../src/workers/ErasureWorker.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";

const makeInfraBundle = (
  configLayer: Layer.Layer<ServerConfig>,
  storeLayer: Layer.Layer<OperationalStore>,
) => {
  const base = Layer.mergeAll(
    configLayer,
    storeLayer,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
  );
  const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(base));
  const vaultLayer = TokenVaultLive.pipe(Layer.provide(base));
  const authServiceLayer = AuthServiceLive.pipe(
    Layer.provide(Layer.mergeAll(base, betterAuthLayer)),
  );
  const sessionLayer = SessionLive.pipe(Layer.provide(authServiceLayer));
  const reconnectAlertsLayer = ReconnectAlertsLive.pipe(Layer.provide(base));
  const erasureNotifierLayer = ErasureNotifierLive.pipe(Layer.provide(base));

  return Layer.mergeAll(
    base,
    betterAuthLayer,
    vaultLayer,
    authServiceLayer,
    sessionLayer,
    reconnectAlertsLayer,
    erasureNotifierLayer,
  );
};

const sha256Base64UrlUnpadded = (input: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    const bytes = new Uint8Array(digest);
    let binary = "";
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  });

const makeSqlConnectionError = (message: string) =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({
      cause: new Error(message),
      message,
    }),
  });

type FakeSqlRow = Readonly<Record<string, boolean | number | string>>;
type FakeSqlParams = Parameters<Connection["execute"]>[1];

const readSqlStringParam = (params: FakeSqlParams, index: number): string =>
  Option.getOrElse(Schema.decodeUnknownOption(Schema.String)(params[index]), () => "");

const makeFakeDomainObjectsSqlClient = (options?: {
  readonly failOnDelete?: boolean;
  readonly onSelectObject?: (objectName: string) => Effect.Effect<void>;
}) => {
  const rows = new Map<string, Map<string, string>>();
  const writeLog: string[] = [];

  const getObjectMap = (objectName: string): Map<string, string> => {
    let map = rows.get(objectName);
    if (map === undefined) {
      map = new Map<string, string>();
      rows.set(objectName, map);
    }
    return map;
  };

  const execute = (
    sqlText: string,
    params: FakeSqlParams = [],
  ): Effect.Effect<readonly FakeSqlRow[], SqlError.SqlError> =>
    Effect.gen(function* () {
      const normalized = sqlText.replace(/\s+/gu, " ").trim().toUpperCase();

      if (
        normalized.startsWith("BEGIN") ||
        normalized.startsWith("COMMIT") ||
        normalized.startsWith("ROLLBACK")
      ) {
        return [];
      }

      if (normalized.includes("TO_REGCLASS('ALCHEMY_DOMAIN_OBJECTS')")) {
        return [{ ready: true }];
      }

      if (normalized.startsWith("CREATE TABLE") || normalized.startsWith("CREATE INDEX")) {
        return [];
      }

      if (normalized.includes("WHERE KEY = '~ALARM'")) {
        const result: Array<{ readonly object: string }> = [];
        for (const [obj, kv] of rows) {
          if (kv.has("~alarm")) {
            result.push({ object: obj });
          }
        }
        return result;
      }

      if (normalized.startsWith("SELECT KEY, VALUE FROM ALCHEMY_DOMAIN_OBJECTS WHERE OBJECT =")) {
        const objectName = readSqlStringParam(params, 0);
        if (options?.onSelectObject !== undefined) {
          yield* options.onSelectObject(objectName);
        }
        const kv = rows.get(objectName);
        if (kv === undefined) {
          return [];
        }
        return Array.from(kv.entries()).map(([key, value]) => ({ key, value }));
      }

      if (normalized.startsWith("INSERT INTO ALCHEMY_DOMAIN_OBJECTS")) {
        for (let idx = 0; idx + 3 < params.length; idx += 4) {
          const objectName = readSqlStringParam(params, idx);
          const key = readSqlStringParam(params, idx + 1);
          const value = readSqlStringParam(params, idx + 2);
          getObjectMap(objectName).set(key, value);
          writeLog.push(`PUT:${objectName}:${key}`);
        }
        return [];
      }

      if (normalized.startsWith("DELETE FROM ALCHEMY_DOMAIN_OBJECTS")) {
        if (options?.failOnDelete === true) {
          return yield* makeSqlConnectionError(
            "Simulated DELETE FROM alchemy_domain_objects failure",
          );
        }
        if (normalized.includes("WHERE OBJECT =") && params.length >= 2) {
          const objectName = readSqlStringParam(params, 0);
          const kv = rows.get(objectName);
          if (kv !== undefined) {
            for (let idx = 1; idx < params.length; idx += 1) {
              kv.delete(readSqlStringParam(params, idx));
            }
          }
          return [];
        }
        const exactParam = readSqlStringParam(params, 0)
          .replace(/^%\//u, "")
          .replace(/\\\\/gu, "\\")
          .replace(/\\_/gu, "_")
          .replace(/\\%/gu, "%");
        const needle = `"workspaceId":"${exactParam}"`;
        for (const [obj, kv] of rows) {
          const matches =
            obj.endsWith(`/${exactParam}`) ||
            obj.includes(`/${exactParam}:`) ||
            Array.from(kv.values()).some((val) => val.includes(needle));
          if (matches) {
            for (const key of Array.from(kv.keys())) {
              const val = kv.get(key) ?? "";
              if (!(key === "meta" && val.includes('"_tag":"Erased"'))) {
                kv.delete(key);
              }
            }
          }
        }
        return [];
      }

      return [];
    });

  const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
  const connection: Connection = {
    execute: (query, params) => execute(query, params),
    executeRaw: (query, params) => execute(query, params),
    executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
    executeUnprepared: (query, params) => execute(query, params),
    executeValues: () => unsupported,
    executeValuesUnprepared: () => unsupported,
  };

  const clientEffect = SqlClient.make({
    acquirer: Effect.succeed(connection),
    compiler: PgClient.makeCompiler(),
    driver: "pg",
    spanAttributes: [],
  }).pipe(Effect.provide(Reactivity.layer));

  return {
    layer: Layer.effect(SqlClient.SqlClient, clientEffect),
    rows,
    writeLog,
  };
};

describe("OperationalStore queue fencing, dead-lettering, and parity hardening", () => {
  it.effect(
    "dead-letters expired final-attempt jobs and fences stale workers with expectedAttempts",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const startMs = yield* Clock.currentTimeMillis;

        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_fence_1",
          kind: "publishPost",
          maxAttempts: 2,
          payloadJson: "{}",
          runAtMs: startMs,
          targetRef: "post_1",
          workspaceId: "ws_1",
        });

        // Worker A claims attempt 1 with a 1s lease.
        const firstClaim = yield* store.claimDueJobs("publishPost", 10, 1_000);
        expect(firstClaim).toHaveLength(1);
        expect(firstClaim[0]?.attempts).toBe(1);

        // Lease expires; Worker B reclaims as attempt 2 with a 1s lease.
        yield* TestClock.adjust(Duration.seconds(2));
        const secondClaim = yield* store.claimDueJobs("publishPost", 10, 1_000);
        expect(secondClaim).toHaveLength(1);
        expect(secondClaim[0]?.attempts).toBe(2);

        // Stale Worker A tries completeJob and failJob with old fencing token (1): both MUST be ignored!
        yield* store.completeJob("job_fence_1", 1);
        yield* store.failJob("job_fence_1", "stale error", null, 1);
        const stillRunning = yield* store.getJob("job_fence_1");
        expect(stillRunning?.status).toBe("running");
        expect(stillRunning?.attempts).toBe(2);
        expect(stillRunning?.lastError).toBeNull();

        // Worker B also crashes and its final-attempt lease expires -> next claimDueJobs dead-letters it!
        yield* TestClock.adjust(Duration.seconds(2));
        const thirdClaim = yield* store.claimDueJobs("publishPost", 10, 1_000);
        expect(thirdClaim).toHaveLength(0);

        const deadLettered = yield* store.getJob("job_fence_1");
        expect(deadLettered?.status).toBe("failed");
        expect(deadLettered?.lastError).toBe(FINAL_ATTEMPT_LEASE_EXPIRED_ERROR);

        // Worker B arriving late after dead-lettering is also fenced out.
        yield* store.completeJob("job_fence_1", 2);
        expect((yield* store.getJob("job_fence_1"))?.status).toBe("failed");

        // Re-enqueueing a failed job from another workspace is ignored; same workspace resets it cleanly.
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_fence_1",
          kind: "publishPost",
          maxAttempts: 2,
          payloadJson: '{"stolen":true}',
          runAtMs: startMs,
          targetRef: "post_1",
          workspaceId: "ws_other",
        });
        expect((yield* store.getJob("job_fence_1"))?.workspaceId).toBe("ws_1");
        expect((yield* store.getJob("job_fence_1"))?.status).toBe("failed");

        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_fence_1",
          kind: "publishPost",
          maxAttempts: 2,
          payloadJson: '{"retried":true}',
          runAtMs: startMs,
          targetRef: "post_1",
          workspaceId: "ws_1",
        });
        const reEnqueued = yield* store.getJob("job_fence_1");
        expect(reEnqueued?.status).toBe("pending");
        expect(reEnqueued?.attempts).toBe(0);
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect(
    "orders claimDueJobs by runAtMs ASC, resolveMemberAuthContext by workspaceId ASC, guards cross-tenant conflicts, and updates SCIM sync atomically",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const now = yield* Clock.currentTimeMillis;

        // Out-of-order enqueue must be claimed strictly by runAtMs ASC.
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_late",
          kind: "webhookDelivery",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: now - 10,
          targetRef: "late",
          workspaceId: "ws_a",
        });
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_early",
          kind: "webhookDelivery",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: now - 5_000,
          targetRef: "early",
          workspaceId: "ws_a",
        });
        const ordered = yield* store.claimDueJobs("webhookDelivery", 10);
        expect(ordered.map((j) => j.id)).toEqual(["job_early", "job_late"]);

        // Deterministic workspace ordering when requestedWorkspaceId is omitted.
        yield* store.upsertMembership({
          email: "member@peal.example",
          mfaEnabled: false,
          name: "Member",
          role: "owner",
          userId: "usr_multi",
          workspaceId: "ws_z",
        });
        yield* store.upsertMembership({
          email: "member@peal.example",
          mfaEnabled: false,
          name: "Member",
          role: "owner",
          userId: "usr_multi",
          workspaceId: "ws_a",
        });
        const defaultCtx = yield* store.resolveMemberAuthContext("usr_multi");
        expect(defaultCtx?.membership.workspaceId).toBe("ws_a");

        // Token full-field same-workspace update + cross-tenant collision error.
        yield* store.saveEncryptedToken({
          accessTokenCiphertext: "v1:tok1",
          accountKind: "social",
          accountRefId: "soc_shared_ref",
          expiresAtMs: null,
          externalAccountId: "ext_1",
          handle: "@old",
          loginCustomerId: null,
          platform: "x",
          refreshTokenCiphertext: null,
          scopes: "tweet.write",
          serviceUrl: null,
          workspaceId: "ws_a",
          xAnalyticsOptIn: false,
        });
        yield* store.saveEncryptedToken({
          accessTokenCiphertext: "v1:tok2",
          accountKind: "social",
          accountRefId: "soc_shared_ref",
          expiresAtMs: null,
          externalAccountId: "ext_2",
          handle: "@new",
          loginCustomerId: "cust_1",
          platform: "bluesky",
          refreshTokenCiphertext: null,
          scopes: "atproto",
          serviceUrl: "https://bsky.social",
          workspaceId: "ws_a",
          xAnalyticsOptIn: true,
        });
        const updatedToken = yield* store.getEncryptedToken("soc_shared_ref");
        expect(updatedToken?.handle).toBe("@new");
        expect(updatedToken?.platform).toBe("bluesky");
        expect(updatedToken?.serviceUrl).toBe("https://bsky.social");
        expect(updatedToken?.externalAccountId).toBe("ext_2");

        const crossTenantTokenExit = yield* Effect.exit(
          store.saveEncryptedToken({
            accessTokenCiphertext: "v1:hijack",
            accountKind: "social",
            accountRefId: "soc_shared_ref",
            expiresAtMs: null,
            externalAccountId: "ext_evil",
            handle: "@evil",
            loginCustomerId: null,
            platform: "x",
            refreshTokenCiphertext: null,
            scopes: "tweet.write",
            serviceUrl: null,
            workspaceId: "ws_z",
            xAnalyticsOptIn: false,
          }),
        );
        expect(Exit.isFailure(crossTenantTokenExit)).toBe(true);
        expect((yield* store.getEncryptedToken("soc_shared_ref"))?.workspaceId).toBe("ws_a");

        // Cross-tenant API key, OAuth app, and visitor token collision errors.
        const keyHash = yield* sha256Hex("peal_live_secret_1");
        yield* store.saveApiKey({
          createdAtIso: "2026-01-01T00:00:00.000Z",
          id: "key_shared",
          lastUsedAtIso: null,
          name: "Prod Key",
          prefix: "peal_live_",
          revoked: false,
          role: "owner",
          scopes: ["workspace:read"],
          secretHash: keyHash,
          userId: "usr_multi",
          workspaceId: "ws_a",
        });
        const crossKeyExit = yield* Effect.exit(
          store.saveApiKey({
            createdAtIso: "2026-01-01T00:00:00.000Z",
            id: "key_shared",
            lastUsedAtIso: null,
            name: "Hijack Key",
            prefix: "peal_live_",
            revoked: false,
            role: "owner",
            scopes: ["workspace:read"],
            secretHash: yield* sha256Hex("peal_live_secret_2"),
            userId: "usr_multi",
            workspaceId: "ws_z",
          }),
        );
        expect(Exit.isFailure(crossKeyExit)).toBe(true);

        yield* store.createOAuthApp({
          clientId: "cli_shared_1",
          createdAtIso: "2026-01-01T00:00:00.000Z",
          createdByUserId: "usr_multi",
          id: "app_shared_1",
          name: "App A",
          redirectUri: "https://app.peal.example/cb",
          scopes: ["workspace:read"],
          status: "active",
          workspaceId: "ws_a",
        });
        const crossAppExit = yield* Effect.exit(
          store.createOAuthApp({
            clientId: "cli_shared_2",
            createdAtIso: "2026-01-01T00:00:00.000Z",
            createdByUserId: "usr_multi",
            id: "app_shared_1",
            name: "App Z",
            redirectUri: "https://evil.example/cb",
            scopes: ["workspace:read"],
            status: "active",
            workspaceId: "ws_z",
          }),
        );
        expect(Exit.isFailure(crossAppExit)).toBe(true);

        const visitorHash = yield* sha256Hex("visitor_tok_1");
        yield* store.saveVisitorToken({
          expiresAtMs: now + 60_000,
          kind: "review",
          metadataJson: "{}",
          resourceId: "rev_1",
          revoked: false,
          tokenHash: visitorHash,
          workspaceId: "ws_a",
        });
        const crossVisitorExit = yield* Effect.exit(
          store.saveVisitorToken({
            expiresAtMs: now + 60_000,
            kind: "review",
            metadataJson: "{}",
            resourceId: "rev_2",
            revoked: false,
            tokenHash: visitorHash,
            workspaceId: "ws_z",
          }),
        );
        expect(Exit.isFailure(crossVisitorExit)).toBe(true);

        // Atomic updateScimSyncStatus preserves concurrently rotated tokenHash.
        yield* store.upsertScimConfig({
          connectionId: "scim_a",
          enabled: true,
          endpointUrl: "https://api.peal.example/scim",
          lastSyncedAt: "Never",
          syncedMembersCount: 0,
          tokenHash: "rotated_hash_v2",
          tokenPrefix: "scim_v2_",
          workspaceId: "ws_a",
        });
        yield* store.updateScimSyncStatus("ws_a", "2026-12-19T10:00:00.000Z");
        const scimAfter = yield* store.getScimConfig("ws_a");
        expect(scimAfter?.tokenHash).toBe("rotated_hash_v2");
        expect(scimAfter?.lastSyncedAt).toBe("2026-12-19T10:00:00.000Z");
        expect(scimAfter?.syncedMembersCount).toBe(1);
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );
});

describe("PostgresClusterRuntime GDPR invalidation and inFlight hydration race hardening", () => {
  it.live(
    "discards stale hydration when workspace is invalidated mid-hydrate and re-hydrates clean post-erasure state",
    () =>
      Effect.gen(function* () {
        const selectEntered = yield* Deferred.make<void>();
        const allowSelectFinish = yield* Deferred.make<void>();
        let workspaceSelectCount = 0;

        const fakeSql = makeFakeDomainObjectsSqlClient({
          onSelectObject: (objectName) =>
            Effect.gen(function* () {
              if (objectName.endsWith("/ws_race_pg") && workspaceSelectCount === 0) {
                workspaceSelectCount += 1;
                yield* Deferred.succeed(selectEntered, undefined);
                yield* Deferred.await(allowSelectFinish);
              } else if (objectName.endsWith("/ws_race_pg")) {
                workspaceSelectCount += 1;
              }
            }),
        });

        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();
        const infra = makeInfraBundle(ServerConfigTest(), OperationalStoreMemory);
        const deps = Layer.mergeAll(
          infra,
          payments.layer,
          dispatcher.layer,
          executor.layer,
          fakeSql.layer,
        );
        const fullLayer = Layer.mergeAll(deps, PealRuntimePostgres.pipe(Layer.provide(deps)));

        yield* Effect.scoped(
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const auth = yield* AuthService;
            const wsId = WorkspaceId.make("ws_race_pg");
            const ownerId = UserId.make("usr_race_owner");

            yield* auth.registerSession({
              secondFactor: true,
              token: "tok_race_person",
              userId: ownerId,
            });
            const personHeaders = Headers.fromInput({ authorization: "Bearer tok_race_person" });

            // Start a command on ws_race_pg that pauses inside the first SQL hydration SELECT.
            const createFiber = yield* Effect.forkChild(
              peal.CreateWorkspace(
                new CreateWorkspace({
                  name: "Race Test WS",
                  ownerId,
                  slug: "race-test-ws",
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: wsId,
                }),
                { headers: personHeaders },
              ),
            );

            // Wait until PostgresClusterRuntime is actively mid-hydration for ws_race_pg.
            yield* Deferred.await(selectEntered);
            // Trigger GDPR workspace invalidation while hydration is in flight!
            yield* invalidatePostgresObjectCacheForWorkspace(wsId);
            // Let the paused hydration SELECT complete; runtime MUST detect the epoch bump and re-hydrate!
            yield* Deferred.succeed(allowSelectFinish, undefined);

            const created = yield* Fiber.join(createFiber);
            expect(created.reply.workspaceId).toBe(wsId);
            expect(workspaceSelectCount).toBeGreaterThanOrEqual(2);

            // Invalidating cached objects does not trigger stale writebacks.
            const writesBefore = fakeSql.writeLog.length;
            yield* invalidatePostgresObjectCacheForWorkspace(wsId);
            expect(fakeSql.writeLog.length).toBe(writesBefore);
          }).pipe(Effect.provide(fullLayer)),
        );
      }),
  );
});

describe("Background workers hardening (PostDispatch, Erasure, LiveVerification, TokenHealth, WebhookDelivery)", () => {
  it.live(
    "PostDispatchWorker retries transient fingerprint errors and skips already-published targets before touching fingerprint dedupe",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_pd_hard");
        const ownerId = UserId.make("usr_pd_owner");
        const socialId = SocialAccountId.make("soc_pd_1");
        const postId = PostId.make("post_pd_1");
        const targetId = PostTargetId.make("tgt_pd_1");

        let failFingerprint = true;
        let publishCallCount = 0;

        const fakeHttp = PublicHttpFake((req) => {
          if (req.url.includes("com.atproto.repo.createRecord")) {
            publishCallCount += 1;
            return {
              body: JSON.stringify({ cid: "cid_1", uri: "at://did:plc:1/app.bsky.feed.post/1" }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();

        const storeLayer = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              checkAndRecordFingerprint: (input) =>
                failFingerprint
                  ? Effect.fail(new OperationalStoreError({ reason: "Transient PG deadlock" }))
                  : inner.checkAndRecordFingerprint(input),
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const infra = makeInfraBundle(ServerConfigTest(), storeLayer);
        const socialLayer = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp));
        const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(infra));
        const deps = Layer.mergeAll(
          infra,
          fakeHttp,
          socialLayer,
          payments.layer,
          executor.layer,
          dispatcherLayer,
        );
        const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const auth = yield* AuthService;
          const vault = yield* TokenVault;

          yield* store.upsertMembership({
            email: "owner@pd.example",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_pd_person",
            userId: ownerId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_pd_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_pd_person" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_pd_owner" });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "PD Hardening",
              ownerId,
              slug: "pd-hardening",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: personHeaders },
          );
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "PD Bluesky",
              externalAccountId: "did:plc:1",
              handle: "@pd.bsky.social",
              loginKind: null,
              platform: "bluesky",
              socialAccountId: socialId,
              tokenExpiresAt: null,
              vaultRef: "vault/bsky/1",
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: socialId,
            credentials: {
              accessToken: Redacted.make("bsky_jwt_1"),
              externalAccountId: "did:plc:1",
              handle: "@pd.bsky.social",
              serviceUrl: "https://bsky.social",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: null,
            scopes: "atproto",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "pd_hard_key_1",
              parts: [{ mediaIds: [], text: "Hello hardened worker" }],
              postId,
              targets: [{ platform: "bluesky", socialAccountId: socialId, targetId }],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* runtime.control.drain;

          // 1. WorkspacePosts.get fails transiently -> MUST retry with backoff (never permanently fail!).
          const scheduledJob = yield* store.getJob(`pub_${wsId}_${postId}`);
          expect(scheduledJob).not.toBeNull();
          const failingPostsPeal: typeof peal = {
            ...peal,
            WorkspacePosts: {
              ...peal.WorkspacePosts,
              get: () =>
                Effect.fail(
                  new Forbidden({ reason: "Simulated transient WorkspacePosts.get error" }),
                ),
            },
          };
          const viewFailRun = yield* runPostDispatchOnce(10).pipe(
            Effect.provideService(PealApi.Client, failingPostsPeal),
          );
          expect(viewFailRun.retriedJobs).toBe(1);
          expect(publishCallCount).toBe(0);

          // 2. Fingerprint store fails transiently -> MUST retry (never default to duplicate:false & publish!).
          yield* store.enqueueJob({
            fingerprint: null,
            id: `publish_fp_retry_${postId}`,
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: JSON.stringify({ postId, workspaceId: wsId }),
            runAtMs: nowMs - 1_000,
            targetRef: postId,
            workspaceId: wsId,
          });
          const firstRun = yield* runPostDispatchOnce(10);
          expect(firstRun.retriedJobs).toBe(1);
          expect(publishCallCount).toBe(0);
          yield* runtime.control.drain;

          // 3. Transient failure clears -> re-enqueue due now and publish succeeds once.
          failFingerprint = false;
          yield* store.enqueueJob({
            fingerprint: null,
            id: `publish_retry_${postId}`,
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: JSON.stringify({ postId, workspaceId: wsId }),
            runAtMs: nowMs - 1_000,
            targetRef: postId,
            workspaceId: wsId,
          });
          const secondRun = yield* runPostDispatchOnce(10);
          expect(secondRun.publishedTargets).toBe(1);
          expect(publishCallCount).toBe(1);
          yield* runtime.control.drain;

          // 3. Post is now settled as "published" -> a duplicate dispatch job (even with inline targets
          //    and a failing fingerprint store) MUST skip BEFORE checkAndRecordFingerprint / adapter.publish!
          failFingerprint = true;
          yield* store.enqueueJob({
            fingerprint: null,
            id: `publish_already_settled_${postId}`,
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: JSON.stringify({
              postId,
              targets: [
                {
                  media: [],
                  platform: "bluesky",
                  socialAccountId: socialId,
                  targetId,
                  text: "Hello hardened worker",
                },
              ],
              workspaceId: wsId,
            }),
            runAtMs: nowMs - 1_000,
            targetRef: postId,
            workspaceId: wsId,
          });
          const thirdRun = yield* runPostDispatchOnce(10);
          expect(thirdRun.deduplicatedTargets).toBe(1);
          expect(thirdRun.publishedTargets).toBe(0);
          expect(publishCallCount).toBe(1);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.live(
    "ErasureWorker propagates S3, Postgres domain delete, and PostHog failures instead of silently completing partial GDPR erasure",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_erase_fail");
        const nowMs = yield* Clock.currentTimeMillis;

        // 1. S3 deletion failure propagates -> job retries and operational rows remain intact.
        const failingMediaLayer = Layer.succeed(MediaStorage, {
          deleteWorkspaceMedia: () =>
            Effect.fail(new MediaStorageError({ reason: "S3 503 during deleteObjects" })),
          presignDownload: () => Effect.succeed("https://cdn.peal.example/file"),
          presignUpload: () =>
            Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
        });

        const s3FailLayer = Layer.mergeAll(
          OperationalStoreMemory,
          PostHogServiceMemory,
          failingMediaLayer,
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.upsertMembership({
            email: "alice@erase.example",
            mfaEnabled: false,
            name: "Alice",
            role: "owner",
            userId: "usr_alice",
            workspaceId: wsId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "erase_s3_fail",
            kind: "erasure",
            maxAttempts: 3,
            payloadJson: JSON.stringify({ actorUserId: "usr_alice", workspaceId: wsId }),
            runAtMs: nowMs - 1_000,
            targetRef: wsId,
            workspaceId: wsId,
          });

          const summary = yield* runErasureOnce(10);
          expect(summary.failedErasures).toBe(1);
          expect(summary.erasedWorkspaces).toBe(0);
          const job = yield* store.getJob("erase_s3_fail");
          expect(job?.status).toBe("pending");
          expect(job?.lastError).toContain("S3 media erasure failed");
          const remainingMembers = yield* store.listWorkspaceMembers(wsId);
          expect(remainingMembers).toHaveLength(1);
        }).pipe(Effect.provide(s3FailLayer));

        // 2. Postgres DELETE FROM alchemy_domain_objects failure propagates!
        const failingSql = makeFakeDomainObjectsSqlClient({ failOnDelete: true });
        const sqlFailLayer = Layer.mergeAll(
          OperationalStoreMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          failingSql.layer,
        );
        const sqlFailExit = yield* Effect.exit(
          eraseWorkspaceCascade({ actorUserId: "usr_alice", workspaceId: wsId }).pipe(
            Effect.provide(sqlFailLayer),
          ),
        );
        expect(Exit.isFailure(sqlFailExit)).toBe(true);

        // 3. PostHog erasePersons failure propagates!
        const failingPosthogLayer = Layer.succeed(PostHogService, {
          capture: () => Effect.void,
          erasePerson: () =>
            Effect.fail(new ErasureDeliveryFailed({ reason: "PostHog 502 Bad Gateway" })),
          erasePersons: () =>
            Effect.fail(new ErasureDeliveryFailed({ reason: "PostHog 502 Bad Gateway" })),
          getCapturedEvents: Effect.succeed([]),
          getErasures: Effect.succeed([]),
        });
        const posthogFailExit = yield* Effect.exit(
          eraseWorkspaceCascade({ actorUserId: "usr_alice", workspaceId: wsId }).pipe(
            Effect.provide([OperationalStoreMemory, failingPosthogLayer, MediaStorageMemory]),
          ),
        );
        expect(Exit.isFailure(posthogFailExit)).toBe(true);

        // 4. MediaStorageLive fails on truncated S3 response without NextContinuationToken.
        const truncatedS3Client = HttpClient.make((req) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(
                `<?xml version="1.0" encoding="UTF-8"?>
                <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
                  <Name>peal-test-media</Name>
                  <IsTruncated>true</IsTruncated>
                  <Contents><Key>workspaces/${wsId}/photo.jpg</Key></Contents>
                </ListBucketResult>`,
                { headers: { "content-type": "application/xml" }, status: 200 },
              ),
            ),
          ),
        );
        const mediaLiveLayer = MediaStorageLive.pipe(Layer.provide(ServerConfigTest()));
        const truncatedExit = yield* Effect.exit(
          Effect.gen(function* () {
            const media = yield* MediaStorage;
            return yield* media.deleteWorkspaceMedia(wsId, truncatedS3Client);
          }).pipe(Effect.provide(mediaLiveLayer)),
        );
        expect(Exit.isFailure(truncatedExit)).toBe(true);
      }),
  );

  it.live(
    "LiveVerificationWorker retries transient vault errors instead of completing the job",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_lv_1");
        const postId = PostId.make("post_lv_1");
        const targetId = PostTargetId.make("tgt_lv_1");
        const socialId = SocialAccountId.make("soc_lv_1");
        const nowMs = yield* Clock.currentTimeMillis;

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();
        const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));

        const failingStoreLayer = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              getEncryptedToken: () =>
                Effect.fail(new OperationalStoreError({ reason: "Transient vault store outage" })),
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const infra = makeInfraBundle(ServerConfigTest(), failingStoreLayer);
        const socialLayer = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp));
        const deps = Layer.mergeAll(
          infra,
          fakeHttp,
          socialLayer,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        );
        const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.enqueueJob({
            fingerprint: null,
            id: "verify_transient_1",
            kind: "liveVerification",
            maxAttempts: 3,
            payloadJson: JSON.stringify({
              externalPostId: "ext_123",
              platform: "x",
              postId,
              socialAccountId: socialId,
              targetId,
              workspaceId: wsId,
            }),
            runAtMs: nowMs - 1_000,
            targetRef: `${postId}:${targetId}`,
            workspaceId: wsId,
          });

          const result = yield* runLiveVerificationOnce(10);
          expect(result.checked).toBe(0);
          const jobAfter = yield* store.getJob("verify_transient_1");
          expect(jobAfter?.status).toBe("pending");
          expect(jobAfter?.attempts).toBe(1);
          expect(jobAfter?.lastError).toContain("Transient vault store outage");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.live(
    "TokenHealthWorker serializes concurrent refreshes per account so single-use refresh tokens only rotate once",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_th_race");
        const socialId = SocialAccountId.make("soc_th_x");
        const refreshStarted = yield* Deferred.make<void>();
        const releaseRefresh = yield* Deferred.make<void>();
        let refreshCalls = 0;

        const slowRefreshClient = HttpClient.make((req) =>
          Effect.gen(function* () {
            if (req.url.includes("api.x.com/2/oauth2/token")) {
              refreshCalls += 1;
              yield* Deferred.succeed(refreshStarted, undefined);
              yield* Deferred.await(releaseRefresh);
              return HttpClientResponse.fromWeb(
                req,
                new Response(
                  JSON.stringify({
                    access_token: "rotated_access_token",
                    expires_in: 7200,
                    refresh_token: "rotated_refresh_token",
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                ),
              );
            }

            return HttpClientResponse.fromWeb(req, new Response("{}", { status: 200 }));
          }),
        );

        const publicHttpLayer = Layer.succeed(PublicHttp, {
          client: slowRefreshClient,
          clientWithPolicy: () => slowRefreshClient,
          execute: (request) => slowRefreshClient.execute(request),
          executeWithPolicy: (request) => slowRefreshClient.execute(request),
        });

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();

        const configLayer = ServerConfigTest({
          xClientId: Option.some("x_test_client"),
          xClientSecret: Option.some(Redacted.make("x_test_secret")),
        });
        const infra = makeInfraBundle(configLayer, OperationalStoreMemory);
        const deps = Layer.mergeAll(
          infra,
          publicHttpLayer,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        );
        const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const nowMs = yield* Clock.currentTimeMillis;

          yield* vault.storeSocialCredential({
            accountRefId: socialId,
            credentials: {
              accessToken: Redacted.make("expiring_access"),
              externalAccountId: "x_user_1",
              handle: "@race_x",
            },
            expiresAtMs: nowMs + 10 * 60 * 1000,
            platform: "x",
            refreshToken: Redacted.make("single_use_refresh_1"),
            scopes: "tweet.write offline.access",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });

          // Launch two concurrent TokenHealthWorker ticks simultaneously.
          const tick1 = yield* Effect.forkChild(runTokenHealthOnce());
          yield* Deferred.await(refreshStarted);
          const tick2 = yield* Effect.forkChild(runTokenHealthOnce());
          yield* Deferred.succeed(releaseRefresh, undefined);

          const [summary1, summary2] = yield* Effect.all([Fiber.join(tick1), Fiber.join(tick2)], {
            concurrency: 2,
          });
          expect(refreshCalls).toBe(1);
          expect(summary1.refreshedCount + summary2.refreshedCount).toBe(1);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.live(
    "WebhookDeliveryWorker caps exponential retry backoff and records both delivery and developer logs",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_wh_cap");
        const nowMs = yield* Clock.currentTimeMillis;

        const fakeHttp = PublicHttpFake(() => ({ body: "Upstream 503", status: 503 }));
        const configValues = makeTestServerConfig();
        const configLayer = ServerConfigTest();
        const storeLayer = OperationalStoreMemory;
        const vaultLayer = TokenVaultLive.pipe(
          Layer.provide(Layer.mergeAll(configLayer, storeLayer)),
        );
        const fullLayer = Layer.mergeAll(configLayer, storeLayer, vaultLayer, fakeHttp);

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const secretCiphertext = yield* encryptSecret(
            Redacted.value(configValues.encryptionKey),
            "whsec_test_123",
          );

          yield* store.saveWebhookEndpoint({
            createdAtIso: "2026-01-01T00:00:00.000Z",
            events: ["post.published"],
            id: "wh_ep_1",
            revoked: false,
            secretCiphertext,
            url: "https://hooks.peal.example/events",
            workspaceId: wsId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "wh_job_cap",
            kind: "webhookDelivery",
            maxAttempts: 40,
            payloadJson: JSON.stringify({
              endpointId: "wh_ep_1",
              endpointUrl: "https://hooks.peal.example/events",
              eventType: "post.published",
              payloadJson: JSON.stringify({ postId: "post_1" }),
              secret: secretCiphertext,
              workspaceId: wsId,
            }),
            runAtMs: nowMs - 1_000,
            targetRef: "wh_ep_1",
            workspaceId: wsId,
          });

          // Advance attempt counter to 10 so unclamped backoff (10s * 2^10 = ~170m) exceeds 15m cap.
          for (let i = 0; i < 10; i += 1) {
            const claimed = yield* store.claimDueJobs("webhookDelivery", 10);
            expect(claimed).toHaveLength(1);
            yield* store.failJob("wh_job_cap", "prior", nowMs - 1_000, claimed[0]?.attempts);
          }

          const beforeTick = yield* Clock.currentTimeMillis;
          const summary = yield* runWebhookDeliveryOnce(10);
          expect(summary.retried).toBe(1);

          const job = yield* store.getJob("wh_job_cap");
          expect(job?.status).toBe("pending");
          expect((job?.runAtMs ?? 0) - beforeTick).toBeLessThanOrEqual(15 * 60 * 1000 + 5_000);

          const logs = yield* store.listDeveloperLogs(wsId, 20);
          expect(logs).toHaveLength(1);
          expect(logs[0]?.statusCode).toBe(503);
        }).pipe(Effect.provide(fullLayer));
      }),
  );
});

describe("EnterpriseAuth fail-closed client verification, strict revocation, and non-destructive deleteUser", () => {
  it.live(
    "fails closed on OAuth store errors, exposes revokeOAuthClientStrict, and keeps user memberships intact when delete-user fails",
    () =>
      Effect.gen(function* () {
        let failOAuthLookup = false;

        const storeLayer = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              findOAuthAppByClientId: (clientId) =>
                failOAuthLookup
                  ? Effect.fail(new OperationalStoreError({ reason: "DB timeout" }))
                  : inner.findOAuthAppByClientId(clientId),
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const configLayer = ServerConfigTest();
        const mailerLayer = MailerMemory;
        const authLayer = PealBetterAuthLive.pipe(
          Layer.provide(Layer.mergeAll(configLayer, storeLayer, mailerLayer)),
        );
        const fullLayer = Layer.mergeAll(configLayer, storeLayer, mailerLayer, authLayer);

        yield* Effect.gen(function* () {
          const betterAuth = yield* PealBetterAuth;
          const store = yield* OperationalStore;

          // 1. revokeOAuthClientStrict & backward-compatible revokeOAuthClient.
          yield* betterAuth.revokeOAuthClient("nonexistent_client");
          const strictRes = yield* Effect.exit(
            betterAuth.revokeOAuthClientStrict("nonexistent_client"),
          );
          expect(Exit.isSuccess(strictRes)).toBe(true);

          // 2. Register a real user + membership + API key, then call delete-user with a WRONG password.
          const signUpRes = yield* Effect.promise(() =>
            betterAuth.handler(
              new Request("https://api.peal.example/api/auth/sign-up/email", {
                body: JSON.stringify({
                  email: "nondestructive@peal.example",
                  name: "Non Destructive",
                  password: "CorrectPassword!2026",
                }),
                headers: { "content-type": "application/json" },
                method: "POST",
              }),
            ),
          );
          expect(signUpRes.status).toBe(200);
          const cookie = signUpRes.headers.get("set-cookie") ?? "";
          const signUpJson = yield* Effect.promise(() => signUpRes.json());
          const signedUp = Schema.decodeUnknownOption(
            Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }),
          )(signUpJson);
          expect(Option.isSome(signedUp)).toBe(true);
          const userId = Option.isSome(signedUp) ? signedUp.value.user.id : "";

          yield* store.upsertMembership({
            email: "nondestructive@peal.example",
            mfaEnabled: false,
            name: "Non Destructive",
            role: "owner",
            userId,
            workspaceId: "ws_keep_me",
          });
          const keyHash = yield* sha256Hex("peal_live_keep_me_secret");
          yield* store.saveApiKey({
            createdAtIso: "2026-01-01T00:00:00.000Z",
            id: "key_keep_me",
            lastUsedAtIso: null,
            name: "Keep Key",
            prefix: "peal_live_",
            revoked: false,
            role: "owner",
            scopes: ["workspace:read"],
            secretHash: keyHash,
            userId,
            workspaceId: "ws_keep_me",
          });

          const failedDeleteRes = yield* Effect.promise(() =>
            betterAuth.handler(
              new Request("https://api.peal.example/api/auth/delete-user", {
                body: JSON.stringify({ password: "WrongPassword!9999" }),
                headers: {
                  "content-type": "application/json",
                  cookie,
                },
                method: "POST",
              }),
            ),
          );
          expect(failedDeleteRes.status).toBeGreaterThanOrEqual(400);

          // Non-destructive beforeDelete: memberships & API keys remain intact!
          const membershipsAfterFailedDelete = yield* store.listMembershipsForUser(userId);
          expect(membershipsAfterFailedDelete).toHaveLength(1);
          const apiKeyAfterFailedDelete = yield* store.findApiKeyByHash(keyHash);
          expect(apiKeyAfterFailedDelete?.revoked).toBe(false);

          // 3. Fail-closed check: active OAuth token passes when store works, fails closed on store error.
          const appReg = yield* betterAuth.registerOAuthApp({
            name: "Fail Closed Client",
            redirectUri: "https://client.peal.example/cb",
            scopes: ["workspace:read"],
          });
          yield* store.createOAuthApp({
            clientId: appReg.clientId,
            createdAtIso: "2026-01-01T00:00:00.000Z",
            createdByUserId: userId,
            id: "app_fail_closed_1",
            name: "Fail Closed Client",
            redirectUri: "https://client.peal.example/cb",
            scopes: ["workspace:read"],
            status: "active",
            workspaceId: "ws_keep_me",
          });
          const rawOpaque = "opaque_active_fail_closed_tok_456";
          const hashedOpaque = yield* sha256Base64UrlUnpadded(rawOpaque);
          yield* Effect.promise(async () => {
            const ctx = await betterAuth.auth.$context;
            await ctx.adapter.create({
              data: {
                clientId: appReg.clientId,
                createdAt: new Date(),
                expiresAt: new Date(Date.now() + 3_600_000),
                scopes: ["workspace:read"],
                token: hashedOpaque,
                userId,
              },
              model: "oauthAccessToken",
            });
          });

          const verifiedOk = yield* betterAuth.verifyOAuthBearer(rawOpaque);
          expect(verifiedOk.active).toBe(true);
          expect(verifiedOk.workspaceId).toBe("ws_keep_me");

          failOAuthLookup = true;
          const verifiedOnError = yield* betterAuth.verifyOAuthBearer(rawOpaque);
          expect(verifiedOnError.active).toBe(false);
          expect(new EnterpriseAuthError({ reason: "typed" })._tag).toBe("EnterpriseAuthError");
        }).pipe(Effect.provide(fullLayer));
      }),
  );
});

describe("PublicHttp unified timeout and DNS rebinding hardening", () => {
  it.live("aborts slowloris streaming response body under unified timeoutMs deadline", () =>
    Effect.gen(function* () {
      let abortedSignal = false;
      let streamCancelled = false;

      const slowlorisFetch: typeof globalThis.fetch = Object.assign(
        (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
          init?.signal?.addEventListener("abort", () => {
            abortedSignal = true;
          });
          const body = new ReadableStream<Uint8Array>({
            cancel: () => {
              streamCancelled = true;
            },
            start: (controller) => {
              controller.enqueue(new TextEncoder().encode("first-chunk"));
            },
          });
          return Promise.resolve(
            new Response(body, { headers: { "content-type": "text/plain" }, status: 200 }),
          );
        },
        { preconnect: globalThis.fetch.preconnect },
      );

      const exit = yield* Effect.gen(function* () {
        const publicHttp = yield* PublicHttp;
        return yield* publicHttp.execute(
          HttpClientRequest.get("https://api.example.com/slowloris"),
        );
      }).pipe(
        Effect.provide(
          PublicHttpLive({
            resolveDns: false,
            timeoutMs: 80,
          }),
        ),
        Effect.provideService(FetchHttpClient.Fetch, slowlorisFetch),
        Effect.exit,
      );

      expect(Exit.isFailure(exit)).toBe(true);
      yield* Effect.sleep(Duration.millis(20));
      expect(abortedSignal || streamCancelled).toBe(true);
    }),
  );

  it.live(
    "blocks post-flight DNS rebinding, single-label internal hostnames, and malformed DNS answers",
    () =>
      Effect.gen(function* () {
        let lookupCall = 0;
        const rebindingResolver = () => {
          lookupCall += 1;
          return Promise.resolve([
            {
              address: lookupCall === 1 ? "93.184.216.34" : "127.0.0.1",
              family: 4,
            },
          ]);
        };

        const rebindFetch: typeof globalThis.fetch = Object.assign(
          (): Promise<Response> => Promise.resolve(new Response("secret", { status: 200 })),
          { preconnect: globalThis.fetch.preconnect },
        );

        const rebindExit = yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;
          return yield* publicHttp.execute(
            HttpClientRequest.get("https://rebind.example.com/data"),
          );
        }).pipe(
          Effect.provide(
            PublicHttpLive({
              dnsResolver: rebindingResolver,
              resolveDns: true,
            }),
          ),
          Effect.provideService(FetchHttpClient.Fetch, rebindFetch),
          Effect.exit,
        );
        expect(Exit.isFailure(rebindExit)).toBe(true);
        expect(lookupCall).toBe(2);

        const singleLabelExit = yield* Effect.exit(
          resolveAndValidateOutboundUrl("https://redis/info", { resolveDns: false }),
        );
        expect(Exit.isFailure(singleLabelExit)).toBe(true);

        const malformedIpExit = yield* Effect.exit(
          resolveAndValidateOutboundUrl("https://weird.example.com/", {
            dnsResolver: () => Promise.resolve([{ address: "not-a-valid-ip", family: 4 }]),
            resolveDns: true,
          }),
        );
        expect(Exit.isFailure(malformedIpExit)).toBe(true);
      }),
  );
});

describe("StripeWebhook hardening (payment_method.detached, upsert propagation, watermark, sub mismatch, interrupt release)", () => {
  it.live(
    "protects paid workspaces on WorkspaceEntitlements errors, ignores out-of-order and mismatched-sub events, propagates billing store failures, and releases dedupe lock on interrupt",
    () =>
      Effect.gen(function* () {
        const stripeSecret = "whsec_peal_hardening_123";
        const wsId = WorkspaceId.make("ws_stripe_hard");
        const ownerId = UserId.make("usr_stripe_owner");

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();

        let failUpsertBilling = false;
        let pauseUpsertEntered: Deferred.Deferred<void> | null = null;
        let pauseUpsertGate: Deferred.Deferred<void> | null = null;

        const storeLayer = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              upsertWorkspaceBilling: (snapshot) =>
                Effect.gen(function* () {
                  if (pauseUpsertEntered !== null && pauseUpsertGate !== null) {
                    yield* Deferred.succeed(pauseUpsertEntered, undefined);
                    yield* Deferred.await(pauseUpsertGate);
                  }
                  if (failUpsertBilling) {
                    return yield* new OperationalStoreError({
                      reason: "Simulated billing upsert PG error",
                    });
                  }

                  return yield* inner.upsertWorkspaceBilling(snapshot);
                }),
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const configLayer = ServerConfigTest({
          billingEnabled: true,
          stripeWebhookSecret: Option.some(Redacted.make(stripeSecret)),
        });
        const infra = makeInfraBundle(configLayer, storeLayer);
        const deps = Layer.mergeAll(infra, payments.layer, dispatcher.layer, executor.layer);
        const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const auth = yield* AuthService;

          yield* store.upsertMembership({
            email: "owner@stripe.example",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_stripe_person",
            userId: ownerId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_stripe_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_stripe_person" });
          const systemHeaders = yield* auth.internalSystemHeaders("stripe-hardening-test");

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Stripe Hardening",
              ownerId,
              slug: "stripe-hardening",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: personHeaders },
          );
          yield* peal.InitializeBilling(
            new InitializeBilling({ billingEnabled: true, workspaceId: wsId }),
            { headers: systemHeaders },
          );
          yield* peal.ChangePlanTier(
            new ChangePlanTier({
              hasPaymentMethod: true,
              stripeCustomerId: StripeId.make("cus_hard_1"),
              stripeSubscriptionId: StripeId.make("sub_new"),
              tier: "pro",
              workspaceId: wsId,
            }),
            { headers: systemHeaders },
          );
          yield* runtime.control.drain;

          const sendSigned = (payload: {
            readonly created: number;
            readonly data: {
              readonly object: {
                readonly customer: string;
                readonly id: string;
                readonly items?: {
                  readonly data: readonly { readonly price: { readonly id: string } }[];
                };
                readonly metadata: { readonly tier?: string; readonly workspace_id: string };
                readonly status?: string;
              };
            };
            readonly id: string;
            readonly type: string;
          }) =>
            Effect.gen(function* () {
              const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
              const rawBody = JSON.stringify(payload);
              const sig = yield* signStripeWebhookPayload(rawBody, stripeSecret, nowSec);

              return yield* processStripeWebhook({ rawBody, signatureHeader: sig });
            });

          // 1. Newer subscription event establishes watermark (created: 2000) & active sub_new.
          const createdRes = yield* sendSigned({
            created: 2_000,
            data: {
              object: {
                customer: "cus_hard_1",
                id: "sub_new",
                items: { data: [{ price: { id: "price_test_pro" } }] },
                metadata: { tier: "pro", workspace_id: wsId },
                status: "active",
              },
            },
            id: "evt_sub_new",
            type: "customer.subscription.updated",
          });
          expect(createdRes.handled).toBe(true);
          expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBe("sub_new");

          // 2. Out-of-order older event (created: 1500 < 2000) MUST be ignored!
          const staleRes = yield* sendSigned({
            created: 1_500,
            data: {
              object: {
                customer: "cus_hard_1",
                id: "sub_new",
                metadata: { workspace_id: wsId },
              },
            },
            id: "evt_sub_older",
            type: "customer.subscription.deleted",
          });
          expect(staleRes.handled).toBe(false);
          expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("pro");

          // 3. Mismatched subscription ID on newer customer.subscription.deleted MUST NOT downgrade active sub_new!
          const mismatchedRes = yield* sendSigned({
            created: 2_100,
            data: {
              object: {
                customer: "cus_hard_1",
                id: "sub_old_cancelled",
                metadata: { workspace_id: wsId },
              },
            },
            id: "evt_sub_mismatch",
            type: "customer.subscription.deleted",
          });
          expect(mismatchedRes.handled).toBe(false);
          expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("pro");
          expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBe("sub_new");

          // 4. upsertWorkspaceBilling failure MUST propagate as HTTP 500 (never swallowed!).
          failUpsertBilling = true;
          const upsertFailExit = yield* Effect.exit(
            sendSigned({
              created: 2_200,
              data: {
                object: {
                  customer: "cus_hard_1",
                  id: "sub_new",
                  items: { data: [{ price: { id: "price_test_agency" } }] },
                  metadata: { tier: "agency", workspace_id: wsId },
                  status: "active",
                },
              },
              id: "evt_upsert_fail",
              type: "customer.subscription.updated",
            }),
          );
          expect(Exit.isFailure(upsertFailExit)).toBe(true);
          failUpsertBilling = false;

          // 5. Fiber interruption mid-webhook releases peal_stripe_events so retry succeeds!
          pauseUpsertEntered = yield* Deferred.make<void>();
          pauseUpsertGate = yield* Deferred.make<void>();
          const interruptPayload = {
            created: 2_300,
            data: {
              object: {
                customer: "cus_hard_1",
                id: "sub_new",
                items: { data: [{ price: { id: "price_test_scale" } }] },
                metadata: { tier: "scale", workspace_id: wsId },
                status: "active",
              },
            },
            id: "evt_interrupt_retry",
            type: "customer.subscription.updated",
          };
          const fiber = yield* Effect.forkChild(sendSigned(interruptPayload));
          yield* Deferred.await(pauseUpsertEntered);
          yield* Fiber.interrupt(fiber);
          pauseUpsertEntered = null;
          pauseUpsertGate = null;

          // Retry same event ID after interrupt: MUST process (not silently skipped as duplicate)!
          const retried = yield* sendSigned(interruptPayload);
          expect(retried.handled).toBe(true);
          expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("scale");

          // 6. payment_method.detached when WorkspaceEntitlements.get fails transiently MUST return 500
          //    instead of downgrading a paid workspace!
          const failingPealClient: typeof peal = {
            ...peal,
            WorkspaceEntitlements: {
              ...peal.WorkspaceEntitlements,
              get: () =>
                Effect.fail(
                  new Forbidden({ reason: "Simulated transient WorkspaceEntitlements.get error" }),
                ),
            },
          };
          const detachedExit = yield* Effect.exit(
            sendSigned({
              created: 2_400,
              data: {
                object: {
                  customer: "cus_hard_1",
                  id: "pm_1",
                  metadata: { workspace_id: wsId },
                },
              },
              id: "evt_pm_detached_fail",
              type: "payment_method.detached",
            }).pipe(Effect.provideService(PealApi.Client, failingPealClient)),
          );
          expect(Exit.isFailure(detachedExit)).toBe(true);
          expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("scale");
        }).pipe(Effect.provide(fullLayer));
      }),
  );
});

describe("ServerConfig placeholder secret rejection", () => {
  it.effect(
    "rejects authSecret and encryptionKey containing replace-me, dev-only, or replace-in-production in production or with DATABASE_URL",
    () =>
      Effect.gen(function* () {
        const strongSecret = "9f4b8c2a1e7d6f0a3b5c8d9e2f1a4b6c7d8e9f0a1b2c3d4e";
        const strongKey = "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0";

        const badSecrets = [
          "replace-me-with-openssl-rand-hex-32-value-here",
          "REPLACE-ME-PRODUCTION-SECRET-12345678901234567890",
          "my-dev-only-secret-that-is-longer-than-32-chars",
          "some-key-replace-in-production-0123456789abcdef",
          "peal",
          "too-short",
        ];

        for (const bad of badSecrets) {
          const badAuthExit = yield* Effect.exit(
            validateServerConfigSecrets(
              makeTestServerConfig({
                authSecret: Redacted.make(bad),
                encryptionKey: Redacted.make(strongKey),
                nodeEnv: "production",
              }),
            ),
          );
          expect(Exit.isFailure(badAuthExit)).toBe(true);

          const badKeyExit = yield* Effect.exit(
            validateServerConfigSecrets(
              makeTestServerConfig({
                authSecret: Redacted.make(strongSecret),
                databaseUrl: Option.some(Redacted.make("postgres://user:pass@localhost/peal")),
                encryptionKey: Redacted.make(bad),
                nodeEnv: "development",
              }),
            ),
          );
          expect(Exit.isFailure(badKeyExit)).toBe(true);
        }

        const validResult = yield* validateServerConfigSecrets(
          makeTestServerConfig({
            authSecret: Redacted.make(strongSecret),
            databaseUrl: Option.some(Redacted.make("postgres://user:pass@localhost/peal")),
            encryptionKey: Redacted.make(strongKey),
            nodeEnv: "production",
          }),
        );
        expect(validResult.nodeEnv).toBe("production");
      }),
  );
});
