import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ChangePlanTier,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  ErasureDeliveryFailed,
  ErasureNotifier,
  Forbidden,
  InitializeBilling,
  PealApi,
  PublishDispatcher,
  SchedulePost,
  StripeId,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { pipe } from "effect/Function";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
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
  cleanupDeletedUserOperationalData,
  recordUserCleanup,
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
  OperationalStorePostgres,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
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
import { domainObjectBelongsToWorkspace } from "../src/runtime/DomainObjectOwnership.ts";
import {
  PealRuntimePostgres,
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { invalidatePostgresObjectCacheForWorkspace } from "../src/runtime/PostgresClusterRuntime.ts";
import { releasePostgresAdvisoryLock } from "../src/shared/AdvisoryLock.ts";
import {
  ErasureNotifierLive,
  PostHogService,
  PostHogServiceMemory,
} from "../src/telemetry/PostHogService.ts";
import {
  ErasureCascadeLive,
  eraseWorkspaceCascade,
  runErasureOnce,
  runUserCleanupOnce,
} from "../src/workers/ErasureWorker.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { WriterFenceOpen } from "./support/postgres-writer.ts";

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
        const result: globalThis.Array<{ readonly object: string }> = [];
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
        return globalThis.Array.from(kv.entries()).map(([key, value]) => ({ key, value }));
      }

      if (normalized.startsWith("INSERT INTO ALCHEMY_DOMAIN_OBJECTS")) {
        const objectName = readSqlStringParam(params, 0);
        for (let index = 2; index + 1 < params.length; index += 2) {
          const key = readSqlStringParam(params, index);
          const value = readSqlStringParam(params, index + 1);
          getObjectMap(objectName).set(key, value);
          writeLog.push(`PUT:${objectName}:${key}`);
        }
        return [];
      }

      if (normalized.includes("DELETE FROM ALCHEMY_DOMAIN_OBJECTS")) {
        if (options?.failOnDelete === true) {
          return yield* makeSqlConnectionError(
            "Simulated DELETE FROM alchemy_domain_objects failure",
          );
        }
        if (normalized.includes("WHERE OBJECT =") && params.length >= 2) {
          const objectName = readSqlStringParam(params, 0);
          const kv = rows.get(objectName);
          if (kv !== undefined) {
            const maybeKeys = Schema.decodeUnknownOption(Schema.Array(Schema.String))(params[1]);
            for (const key of Option.getOrElse(maybeKeys, () => [])) {
              kv.delete(key);
            }
          }
          return [];
        }
        const workspaceId = readSqlStringParam(params, 0).split("/")[1] ?? "";
        for (const [obj, kv] of rows) {
          const matches = domainObjectBelongsToWorkspace(obj, kv, workspaceId);
          if (matches) {
            for (const key of globalThis.Array.from(kv.keys())) {
              const value = kv.get(key) ?? "";
              if (!(key === "meta" && value.includes('"_tag":"Erased"'))) {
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
          kind: "webhookDelivery",
          maxAttempts: 2,
          payloadJson: "{}",
          runAtMs: startMs,
          targetRef: "post_1",
          workspaceId: "ws_1",
        });

        // Worker A claims attempt 1 with a 1s lease.
        const firstClaim = yield* store.claimDueJobs("webhookDelivery", {
          limit: 10,
          leaseMs: 1_000,
        });
        expect(firstClaim).toHaveLength(1);
        expect(firstClaim[0]?.attempts).toBe(1);

        // Lease expires; Worker B reclaims as attempt 2 with a 1s lease.
        yield* TestClock.adjust(Duration.seconds(2));
        const secondClaim = yield* store.claimDueJobs("webhookDelivery", {
          limit: 10,
          leaseMs: 1_000,
        });
        expect(secondClaim).toHaveLength(1);
        expect(secondClaim[0]?.attempts).toBe(2);

        // Stale Worker A tries completeJob and failJob with old fencing token (1): both MUST be ignored!
        yield* store.completeJob({
          workspaceId: "ws_1",
          jobId: "job_fence_1",
          expectedAttempts: 1,
        });
        yield* store.failJob({
          workspaceId: "ws_1",
          jobId: "job_fence_1",
          reason: "stale error",
          retryAtMs: null,
          expectedAttempts: 1,
        });
        const stillRunning = yield* store.getJob("job_fence_1");
        expect(stillRunning?.status).toBe("running");
        expect(stillRunning?.attempts).toBe(2);
        expect(stillRunning?.lastError).toBeNull();

        // Worker B also crashes and its final-attempt lease expires -> next claimDueJobs dead-letters it!
        yield* TestClock.adjust(Duration.seconds(2));
        const thirdClaim = yield* store.claimDueJobs("webhookDelivery", {
          limit: 10,
          leaseMs: 1_000,
        });
        expect(thirdClaim).toHaveLength(0);

        const deadLettered = yield* store.getJob("job_fence_1");
        expect(deadLettered?.status).toBe("failed");
        expect(deadLettered?.lastError).toBe(FINAL_ATTEMPT_LEASE_EXPIRED_ERROR);

        // Worker B arriving late after dead-lettering is also fenced out.
        yield* store.completeJob({
          workspaceId: "ws_1",
          jobId: "job_fence_1",
          expectedAttempts: 2,
        });
        expect((yield* store.getJob("job_fence_1"))?.status).toBe("failed");

        // Re-enqueueing a failed job from another workspace fails; same workspace resets it cleanly.
        const stolen = yield* store
          .enqueueJob({
            fingerprint: null,
            id: "job_fence_1",
            kind: "webhookDelivery",
            maxAttempts: 2,
            payloadJson: '{"stolen":true}',
            runAtMs: startMs,
            targetRef: "post_1",
            workspaceId: "ws_other",
          })
          .pipe(Effect.exit);
        expect(Exit.isFailure(stolen)).toBe(true);
        expect((yield* store.getJob("job_fence_1"))?.workspaceId).toBe("ws_1");
        expect((yield* store.getJob("job_fence_1"))?.status).toBe("failed");

        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_fence_1",
          kind: "webhookDelivery",
          maxAttempts: 2,
          payloadJson: '{"retried":true}',
          runAtMs: startMs,
          targetRef: "post_1",
          workspaceId: "ws_1",
        });

        // Expired final-attempt `publishPost` rows are NOT silently dead-lettered by `claimDueJobs`;
        // `reapExpiredFinalAttemptJobs` re-leases them so PostDispatchWorker settles domain state first.
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_pub_reap_1",
          kind: "publishPost",
          maxAttempts: 1,
          payloadJson: "{}",
          runAtMs: startMs,
          targetRef: "post_reap_1",
          workspaceId: "ws_1",
        });
        const pubClaim = yield* store.claimDueJobs("publishPost", { limit: 10, leaseMs: 1_000 });
        expect(pubClaim).toHaveLength(1);
        yield* TestClock.adjust(Duration.seconds(2));
        const pubAfterExpiry = yield* store.claimDueJobs("publishPost", {
          limit: 10,
          leaseMs: 1_000,
        });
        expect(pubAfterExpiry).toHaveLength(0);
        const pubBeforeReap = yield* store.getJob("job_pub_reap_1");
        expect(pubBeforeReap?.status).toBe("running");
        const reaped = yield* store.reapExpiredFinalAttemptJobs("publishPost", {
          limit: 10,
          leaseMs: 1_000,
        });
        expect(reaped).toHaveLength(1);
        const pubAfterReap = yield* store.getJob("job_pub_reap_1");
        expect(pubAfterReap?.status).toBe("running");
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
        const ordered = yield* store.claimDueJobs("webhookDelivery", { limit: 10 });
        expect(ordered.map((job) => job.id)).toEqual(["job_early", "job_late"]);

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
          WriterFenceOpen,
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

            // Wait for CreateWorkspace + DomainSync InitializeBilling async view projections
            // to finish writing before asserting that cache invalidation triggers zero writes.
            const sysHeaders = yield* auth.internalSystemHeaders("race-test-settle");
            yield* Effect.gen(function* () {
              const members = yield* peal.WorkspaceMembers.get(wsId, { headers: sysHeaders });
              const entitlements = yield* peal.WorkspaceEntitlements.get(wsId, {
                headers: sysHeaders,
              });
              if (members === null || entitlements === null) {
                return yield* Effect.fail("views_pending" as const);
              }
            }).pipe(Effect.retry(Schedule.spaced("5 millis").pipe(Schedule.upTo({ times: 40 }))));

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

        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("com.atproto.repo.createRecord")) {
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
          const scheduledJob = yield* store.getJob(publishJobId(wsId, postId).id);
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
          abortMultipartUpload: () =>
            Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
          completeMultipartUpload: () =>
            Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
          deleteMediaFiles: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          deleteWorkspaceMedia: () =>
            Effect.fail(new MediaStorageError({ reason: "S3 503 during deleteObjects" })),
          hasObject: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          initiateMultipartUpload: () =>
            Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
          presignDownload: () => Effect.succeed("https://cdn.peal.example/file"),
          presignUpload: () =>
            Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
          presignUploadParts: () =>
            Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
          storeObject: () =>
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
        const failingPosthogLayer = Layer.effect(
          PostHogService,
          Effect.gen(function* () {
            const inner = yield* PostHogService;

            return {
              ...inner,
              erasePerson: () =>
                Effect.fail(new ErasureDeliveryFailed({ reason: "PostHog 502 Bad Gateway" })),
              erasePersons: () =>
                Effect.fail(new ErasureDeliveryFailed({ reason: "PostHog 502 Bad Gateway" })),
            };
          }),
        ).pipe(Layer.provide(PostHogServiceMemory));
        const posthogFailExit = yield* Effect.exit(
          eraseWorkspaceCascade({ actorUserId: "usr_alice", workspaceId: wsId }).pipe(
            Effect.provide([OperationalStoreMemory, failingPosthogLayer, MediaStorageMemory]),
          ),
        );
        expect(Exit.isFailure(posthogFailExit)).toBe(true);

        // 4. MediaStorageLive fails on truncated S3 response without NextContinuationToken.
        const truncatedS3Client = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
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

        const slowRefreshClient = HttpClient.make((request) =>
          Effect.gen(function* () {
            if (request.url.includes("api.x.com/2/oauth2/token")) {
              refreshCalls += 1;
              yield* Deferred.succeed(refreshStarted, undefined);
              yield* Deferred.await(releaseRefresh);
              return HttpClientResponse.fromWeb(
                request,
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

            return HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 }));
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

          // Advance attempt counter to 10 so backoff hits the final 15h step (54,000s) of WEBHOOK_RETRY_BACKOFF_SECONDS.
          for (let index = 0; index < 10; index += 1) {
            const claimed = yield* store.claimDueJobs("webhookDelivery", { limit: 10 });
            expect(claimed).toHaveLength(1);
            yield* store.failJob({
              workspaceId: wsId,
              jobId: "wh_job_cap",
              reason: "prior",
              retryAtMs: nowMs - 1_000,
              expectedAttempts: claimed[0]?.attempts,
            });
          }

          const beforeTick = yield* Clock.currentTimeMillis;
          const summary = yield* runWebhookDeliveryOnce(10);
          expect(summary.retried).toBe(1);

          const job = yield* store.getJob("wh_job_cap");
          expect(job?.status).toBe("pending");
          expect((job?.runAtMs ?? 0) - beforeTick).toBeGreaterThanOrEqual(54_000 * 1000 - 1_000);
          expect((job?.runAtMs ?? 0) - beforeTick).toBeLessThanOrEqual(54_000 * 1000 + 5_000);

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
          const maybeSignUp = Schema.decodeUnknownOption(
            Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }),
          )(signUpJson);
          expect(Option.isSome(maybeSignUp)).toBe(true);
          const userId = Option.isSome(maybeSignUp) ? maybeSignUp.value.user.id : "";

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
            const context = await betterAuth.auth.$context;
            const grantedAt = new Date();
            await context.adapter.create({
              data: {
                clientId: appReg.clientId,
                createdAt: grantedAt,
                referenceId: "ws_keep_me",
                scopes: ["workspace:read"],
                updatedAt: grantedAt,
                userId,
              },
              model: "oauthConsent",
            });
            await context.adapter.create({
              data: {
                clientId: appReg.clientId,
                createdAt: grantedAt,
                expiresAt: new Date(Date.now() + 3_600_000),
                referenceId: "ws_keep_me",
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
          const failedCheck = yield* betterAuth.verifyOAuthBearer(rawOpaque).pipe(Effect.flip);
          expect(failedCheck._tag).toBe("CredentialReadError");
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
            const beforeBillingWrite = Effect.gen(function* () {
              if (pauseUpsertEntered !== null && pauseUpsertGate !== null) {
                yield* Deferred.succeed(pauseUpsertEntered, undefined);
                yield* Deferred.await(pauseUpsertGate);
              }
              if (failUpsertBilling) {
                return yield* new OperationalStoreError({
                  reason: "Simulated billing upsert PG error",
                });
              }
            });

            return {
              ...inner,
              updateWorkspaceBilling: (snapshot) =>
                Effect.andThen(beforeBillingWrite, inner.updateWorkspaceBilling(snapshot)),
              upsertWorkspaceBilling: (snapshot) =>
                Effect.andThen(beforeBillingWrite, inner.upsertWorkspaceBilling(snapshot)),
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
          yield* peal
            .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }), {
              headers: systemHeaders,
            })
            .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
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
              const sig = yield* signStripeWebhookPayload(rawBody, {
                secret: stripeSecret,
                timestampSeconds: nowSec,
              });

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

          // 5. Fiber interruption mid-webhook records nothing in peal_stripe_events so retry succeeds!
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

describe("Swarm server-core audit fixes (#11 #4, #12 #1-#6, #14 #3)", () => {
  it.live(
    "PostDispatchWorker skips confirmed published target and settles ambiguous network_error target as unconfirmed on 2-target retry (#12 #1)",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_mt_retry");
        const ownerId = UserId.make("usr_mt_owner");
        const socialA = SocialAccountId.make("soc_mt_a");
        const socialB = SocialAccountId.make("soc_mt_b");
        const postId = PostId.make("post_mt_1");
        const ambigPostId = PostId.make("post_mt_ambig");
        const targetA = PostTargetId.make("tgt_mt_a");
        const targetB = PostTargetId.make("tgt_mt_b");
        const ambigTargetA = PostTargetId.make("tgt_mt_ambig_a");
        const ambigTargetB = PostTargetId.make("tgt_mt_ambig_b");

        let callsA = 0;
        let callsB = 0;
        let rateLimitB = true;
        let ambigNetworkErrorA = false;

        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("com.atproto.repo.createRecord")) {
            const authHeader = request.headers["authorization"] ?? "";
            if (authHeader.includes("jwt_soc_mt_a")) {
              callsA += 1;
              if (ambigNetworkErrorA) {
                return { body: JSON.stringify({ error: "ServiceUnavailable" }), status: 503 };
              }
              return {
                body: JSON.stringify({
                  cid: "cid_a",
                  uri: "at://did:plc:mt_a/app.bsky.feed.post/1",
                }),
                status: 200,
              };
            }
            callsB += 1;
            if (rateLimitB) {
              return { body: JSON.stringify({ error: "RateLimitExceeded" }), status: 429 };
            }
            return {
              body: JSON.stringify({ cid: "cid_b", uri: "at://did:plc:mt_b/app.bsky.feed.post/1" }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const configLayer = ServerConfigTest({ billingEnabled: false });
        const base = Layer.mergeAll(
          configLayer,
          OperationalStoreMemory,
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
        const infra = Layer.mergeAll(
          base,
          betterAuthLayer,
          vaultLayer,
          authServiceLayer,
          sessionLayer,
          reconnectAlertsLayer,
          erasureNotifierLayer,
        );
        const runtime = makePealRuntimeInMemory();
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();
        const adapters = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp));
        const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(infra));
        const deps = Layer.mergeAll(
          infra,
          fakeHttp,
          adapters,
          payments.layer,
          executor.layer,
          dispatcherLayer,
        );
        const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const mailer = yield* Mailer;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;

          yield* store.upsertMembership({
            email: "owner@mt.example",
            mfaEnabled: true,
            name: "MT Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_mt_person",
            userId: ownerId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_mt_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_mt_person" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_mt_owner" });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "MT Workspace",
              ownerId,
              slug: "mt-workspace",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: personHeaders },
          );
          for (const [socId, did, handle] of [
            [socialA, "did:plc:mt_a", "@a.bsky.social"],
            [socialB, "did:plc:mt_b", "@b.bsky.social"],
          ] as const) {
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: handle,
                externalAccountId: did,
                handle,
                loginKind: null,
                platform: "bluesky",
                socialAccountId: socId,
                tokenExpiresAt: null,
                vaultRef: `vault/${socId}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: socId,
              credentials: {
                accessToken: Redacted.make(`jwt_${socId}`),
                externalAccountId: did,
                handle,
                serviceUrl: "https://bsky.social",
              },
              expiresAtMs: null,
              platform: "bluesky",
              refreshToken: null,
              scopes: "atproto",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
          }

          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "mt_post_key",
              parts: [{ mediaIds: [], text: "Multi-target retry post" }],
              postId,
              targets: [
                { platform: "bluesky", socialAccountId: socialA, targetId: targetA },
                { platform: "bluesky", socialAccountId: socialB, targetId: targetB },
              ],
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
          const jobId = publishJobId(wsId, postId).id;
          let scheduledJob = yield* store.getJob(jobId);
          for (let attempt = 0; attempt < 50 && scheduledJob === null; attempt += 1) {
            yield* Effect.sleep("5 millis");
            yield* runtime.control.drain;
            scheduledJob = yield* store.getJob(jobId);
          }
          expect(scheduledJob).not.toBeNull();

          // Attempt 1: target A publishes; target B hits 429 rate limit -> job retries.
          const firstRun = yield* runPostDispatchOnce(10);
          expect(firstRun.publishedTargets).toBe(1);
          expect(firstRun.retriedJobs).toBe(1);
          expect(callsA).toBe(1);
          expect(callsB).toBeGreaterThanOrEqual(1);
          const callsBAfterFirst = callsB;
          yield* runtime.control.drain;

          // (a) Re-arm job due now: target A fingerprint is confirmed=true, so attempt 2 skips A
          // with zero "unconfirmed" settlement or failure alert while publishing target B.
          rateLimitB = false;
          const job = yield* store.getJob(publishJobId(wsId, postId).id);
          expect(job).not.toBeNull();
          expect(job?.attempts).toBe(1);
          yield* store.failJob({
            workspaceId: wsId,
            jobId: publishJobId(wsId, postId).id,
            reason: "retry now",
            retryAtMs: nowMs - 1_000,
          });

          const secondRun = yield* runPostDispatchOnce(10);
          expect(secondRun.deduplicatedTargets).toBe(1);
          expect(secondRun.publishedTargets).toBe(1);
          expect(secondRun.failedTargets).toBe(0);
          expect(callsA).toBe(1);
          expect(callsB).toBe(callsBAfterFirst + 1);
          const sentEmailsAfterConfirmedRetry = yield* mailer.getSentEmails;
          expect(sentEmailsAfterConfirmedRetry).toEqual([]);

          // (b) Ambiguous network_error leaves target A fingerprint confirmed=false, so attempt 2
          // still settles target A as "unconfirmed" and alerts the workspace owner.
          ambigNetworkErrorA = true;
          rateLimitB = true;
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "mt_ambig_post_key",
              parts: [{ mediaIds: [], text: "Multi-target ambiguous retry post" }],
              postId: ambigPostId,
              targets: [
                { platform: "bluesky", socialAccountId: socialA, targetId: ambigTargetA },
                { platform: "bluesky", socialAccountId: socialB, targetId: ambigTargetB },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: ambigPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* runtime.control.drain;
          const ambigJobId = publishJobId(wsId, ambigPostId).id;
          let ambigJob = yield* store.getJob(ambigJobId);
          for (let attempt = 0; attempt < 50 && ambigJob === null; attempt += 1) {
            yield* Effect.sleep("5 millis");
            yield* runtime.control.drain;
            ambigJob = yield* store.getJob(ambigJobId);
          }
          expect(ambigJob).not.toBeNull();

          const ambigFirstRun = yield* runPostDispatchOnce(10);
          expect(ambigFirstRun.publishedTargets).toBe(0);
          expect(ambigFirstRun.retriedJobs).toBe(1);
          yield* runtime.control.drain;

          ambigNetworkErrorA = false;
          rateLimitB = false;
          const ambigRetryJob = yield* store.getJob(ambigJobId);
          expect(ambigRetryJob).not.toBeNull();
          expect(ambigRetryJob?.attempts).toBe(1);
          yield* store.failJob({
            workspaceId: wsId,
            jobId: ambigJobId,
            reason: "retry now",
            retryAtMs: nowMs - 1_000,
          });

          const ambigSecondRun = yield* runPostDispatchOnce(10);
          expect(ambigSecondRun.deduplicatedTargets).toBe(1);
          expect(ambigSecondRun.failedTargets).toBe(1);
          expect(ambigSecondRun.publishedTargets).toBe(1);
          const sentEmailsAfterAmbig = yield* mailer.getSentEmails;
          expect(sentEmailsAfterAmbig.length).toBeGreaterThanOrEqual(1);
          expect(
            sentEmailsAfterAmbig.some(
              (entry) =>
                entry.email.kind === "postPublishFailed" &&
                entry.email.failures.some((failure) => failure.unconfirmed),
            ),
          ).toBe(true);
          expect(
            pipe(
              sentEmailsAfterAmbig,
              Array.map(({ email }) => email),
              Array.filter((email) => email.kind === "postPublishFailed"),
              Array.map((email) => email.workspaceName),
            ),
          ).toContain("MT Workspace");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "emitWebhook and ErasureCascadeLive use deterministic IDs across retries (#11 #4)",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_det_ids");
        const failingMedia = Layer.succeed(MediaStorage, {
          abortMultipartUpload: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          completeMultipartUpload: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          deleteMediaFiles: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          deleteWorkspaceMedia: () =>
            Effect.fail(new MediaStorageError({ reason: "Transient S3 error" })),
          hasObject: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          initiateMultipartUpload: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          presignDownload: () => Effect.succeed("https://cdn.peal.example/file"),
          presignUpload: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          presignUploadParts: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
          storeObject: () => Effect.fail(new MediaStorageError({ reason: "unused" })),
        });
        const storeLayer = OperationalStoreMemory;
        const deps = Layer.mergeAll(storeLayer, PostHogServiceMemory, failingMedia);
        const testRuntimeContext = {
          Type: "Peal.TestRuntimeContext",
          env: {},
          get: <T>() => Effect.succeed<T | undefined>(undefined),
          id: "test-det-ids",
          set: (key: string) => Effect.succeed(key),
        };
        const fullLayer = Layer.mergeAll(
          deps,
          PublishDispatcherLive.pipe(Layer.provide(storeLayer)),
          ErasureCascadeLive.pipe(Layer.provide(deps)),
          Layer.succeed(RuntimeContext, testRuntimeContext),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const dispatcher = yield* PublishDispatcher;
          const erasure = yield* ErasureNotifier;

          yield* store.saveWebhookEndpoint({
            createdAtIso: "2026-01-01T00:00:00.000Z",
            events: ["post.published"],
            id: "wh_ep_det",
            revoked: false,
            secretCiphertext: "enc_secret",
            url: "https://hooks.example.com/peal",
            workspaceId: wsId,
          });

          // Advance clock between two emitWebhook retries -> still 1 audit event & 1 delivery job.
          yield* dispatcher.emitWebhook({
            eventType: "post.published",
            postId: PostId.make("post_det_1"),
            workspaceId: wsId,
          });
          yield* TestClock.adjust("5 seconds");
          yield* dispatcher.emitWebhook({
            eventType: "post.published",
            postId: PostId.make("post_det_1"),
            workspaceId: wsId,
          });

          const audits = yield* store.listAuditEvents(wsId, 10);
          expect(audits).toHaveLength(1);
          expect(audits[0]?.id).toBe(`aud_wh:${wsId}:post_det_1:post.published`);

          const jobs = yield* store.claimDueJobs("webhookDelivery", { limit: 10 });
          expect(jobs).toHaveLength(1);
          expect(jobs[0]?.id).toBe(`wh:${wsId}:wh_ep_det:post_det_1:post.published`);

          // Advance clock between two ErasureCascadeLive failures -> still 1 deterministic erase:<wsId> job.
          const firstErase = yield* Effect.exit(
            erasure.purgeWorkspace({ erasedBy: UserId.make("usr_owner"), workspaceId: wsId }),
          );
          expect(Exit.isFailure(firstErase)).toBe(true);
          yield* TestClock.adjust("5 seconds");
          const secondErase = yield* Effect.exit(
            erasure.purgeWorkspace({ erasedBy: UserId.make("usr_owner"), workspaceId: wsId }),
          );
          expect(Exit.isFailure(secondErase)).toBe(true);

          const eraseJob = yield* store.getJob(`erase:${wsId}`);
          expect(eraseJob).not.toBeNull();
          expect(eraseJob?.kind).toBe("erasure");
          yield* TestClock.adjust("20 seconds");
          const allEraseJobs = yield* store.claimDueJobs("erasure", { limit: 10 });
          expect(allEraseJobs).toHaveLength(1);
          expect(allEraseJobs[0]?.id).toBe(`erase:${wsId}`);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.live(
    "StripeWebhook serializes concurrent per-workspace events and OperationalStoreMemory rejects stale billing watermarks (#12 #3)",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_stripe_race");
        const ownerId = UserId.make("usr_stripe_race");
        const webhookSecret = "whsec_race_test_secret";

        const configLayer = ServerConfigTest({
          billingEnabled: true,
          stripeWebhookSecret: Option.some(Redacted.make(webhookSecret)),
        });
        const infra = makeInfraBundle(configLayer, OperationalStoreMemory);
        const runtime = makePealRuntimeInMemory();
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();
        const dispatcher = makePublishDispatcherMemory();
        const deps = Layer.mergeAll(infra, payments.layer, executor.layer, dispatcher.layer);
        const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;

          yield* store.upsertMembership({
            email: "owner@striperace.example",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_sr_person",
            userId: ownerId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_sr_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_sr_person" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_sr_owner" });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Stripe Race WS",
              ownerId,
              slug: "stripe-race-ws",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: personHeaders },
          );
          const systemHeaders = yield* auth.internalSystemHeaders("stripe-race-test");
          yield* peal
            .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }), {
              headers: systemHeaders,
            })
            .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));

          interface StripeWebhookTestEvent {
            readonly created: number;
            readonly data: {
              readonly object: {
                readonly customer: string;
                readonly id: string;
                readonly metadata: {
                  readonly planTier: string;
                  readonly workspace_id: string;
                };
                readonly status: string;
              };
            };
            readonly id: string;
            readonly type: string;
          }

          const sendSigned = (payload: StripeWebhookTestEvent) =>
            Effect.gen(function* () {
              const rawBody = JSON.stringify(payload);
              const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
              const signatureHeader = yield* signStripeWebhookPayload(rawBody, {
                secret: webhookSecret,
                timestampSeconds: nowSeconds,
              });
              return yield* processStripeWebhook({ rawBody, signatureHeader });
            });

          // Hold newer event (created=200, scale, sub_2) inside the per-workspace lock before
          // launching older event (created=100, pro, sub_1), proving the semaphore serializes
          // them so older observes watermark=200 and returns handled=false without regressing tier.
          const newerEnteredBilling = yield* Deferred.make<void>();
          const allowNewerFinish = yield* Deferred.make<void>();
          let readCount = 0;
          const gatedStore: typeof store = {
            ...store,
            getWorkspaceBilling: (id) =>
              Effect.gen(function* () {
                readCount += 1;
                if (readCount === 1) {
                  yield* Deferred.succeed(newerEnteredBilling, undefined);
                  yield* Deferred.await(allowNewerFinish);
                }
                return yield* store.getWorkspaceBilling(id);
              }),
          };

          const newerFiber = yield* Effect.forkChild(
            sendSigned({
              created: 200,
              data: {
                object: {
                  customer: "cus_race_1",
                  id: "sub_2",
                  metadata: { planTier: "scale", workspace_id: wsId },
                  status: "active",
                },
              },
              id: "evt_race_new",
              type: "customer.subscription.updated",
            }).pipe(Effect.provideService(OperationalStore, gatedStore)),
          );
          yield* Deferred.await(newerEnteredBilling);

          const olderFiber = yield* Effect.forkChild(
            sendSigned({
              created: 100,
              data: {
                object: {
                  customer: "cus_race_1",
                  id: "sub_1",
                  metadata: { planTier: "pro", workspace_id: wsId },
                  status: "active",
                },
              },
              id: "evt_race_old",
              type: "customer.subscription.updated",
            }).pipe(Effect.provideService(OperationalStore, gatedStore)),
          );
          yield* Effect.sleep("20 millis");
          expect(readCount).toBe(1);
          yield* Deferred.succeed(allowNewerFinish, undefined);

          const newerRes = yield* Fiber.join(newerFiber);
          const olderRes = yield* Fiber.join(olderFiber);
          expect(newerRes.handled).toBe(true);
          expect(olderRes.handled).toBe(false);

          const billingAfterRace = yield* store.getWorkspaceBilling(wsId);
          expect(billingAfterRace?.tier).toBe("scale");
          expect(billingAfterRace?.stripeSubscriptionId).toBe("sub_2");
          expect(billingAfterRace?.lastStripeEventCreated).toBe(200);

          yield* runtime.control.drain;
          const entAfterRace = yield* peal.WorkspaceEntitlements.get(wsId, {
            headers: ownerHeaders,
          });
          expect(entAfterRace?.tier).toBe("scale");

          // Direct stale upsertWorkspaceBilling must also be ignored by watermark guard.
          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            lastStripeEventCreated: 150,
            stripeCustomerId: "cus_stale",
            stripeSubscriptionId: "sub_stale",
            tier: "pro",
            workspaceId: wsId,
          });
          const billingAfterStale = yield* store.getWorkspaceBilling(wsId);
          expect(billingAfterStale?.tier).toBe("scale");
          expect(billingAfterStale?.stripeSubscriptionId).toBe("sub_2");
          expect(billingAfterStale?.lastStripeEventCreated).toBe(200);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "OperationalStoreMemory enforces saveWebhookEndpoint workspace ownership (#12 #6) and non-destructive peekOAuthState + expected consumeOAuthState (#14 #3)",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;

        // Cross-workspace webhook endpoint overwrite MUST fail.
        yield* store.saveWebhookEndpoint({
          createdAtIso: "2026-01-01T00:00:00.000Z",
          events: ["post.published"],
          id: "wh_shared_id",
          revoked: false,
          secretCiphertext: "enc_a",
          url: "https://a.example.com/hook",
          workspaceId: "ws_owner_a",
        });
        const hijackExit = yield* Effect.exit(
          store.saveWebhookEndpoint({
            createdAtIso: "2026-01-02T00:00:00.000Z",
            events: ["post.failed"],
            id: "wh_shared_id",
            revoked: false,
            secretCiphertext: "enc_b",
            url: "https://b.example.com/hook",
            workspaceId: "ws_attacker_b",
          }),
        );
        expect(Exit.isFailure(hijackExit)).toBe(true);
        const ownerEndpoints = yield* store.listActiveWebhookEndpoints("ws_owner_a");
        expect(ownerEndpoints).toHaveLength(1);
        expect(ownerEndpoints[0]?.url).toBe("https://a.example.com/hook");

        // OAuth state peek + conditional consume must never burn valid state on mismatched kind/provider.
        yield* store.saveOAuthState({
          codeVerifier: "verifier_123",
          connectTokenHash: null,
          expiresAtMs: nowMs + 60_000,
          kind: "social",
          provider: "x",
          redirectAfter: "/settings",
          state: "state_xyz",
          workspaceId: "ws_owner_a",
        });

        const peeked = yield* store.peekOAuthState("state_xyz");
        expect(peeked?.provider).toBe("x");

        const wrongKind = yield* store.consumeOAuthState("state_xyz", {
          kind: "ad",
          provider: "x",
        });
        expect(wrongKind).toBeNull();
        const wrongProvider = yield* store.consumeOAuthState("state_xyz", {
          kind: "social",
          provider: "linkedin",
        });
        expect(wrongProvider).toBeNull();

        // Valid state still survives!
        expect((yield* store.peekOAuthState("state_xyz"))?.codeVerifier).toBe("verifier_123");

        const consumed = yield* store.consumeOAuthState("state_xyz", {
          kind: "social",
          provider: "x",
        });
        expect(consumed?.workspaceId).toBe("ws_owner_a");
        const afterConsume = yield* store.peekOAuthState("state_xyz");
        expect(afterConsume).toBeNull();
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect(
    "OperationalStorePostgres emits atomic SQL guards for billing watermark, webhook ownership, OAuth state expectation, and audit dedupe (#11 #4, #12 #3/#6, #14 #3)",
    () =>
      Effect.gen(function* () {
        const queries: string[] = [];
        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const connection: Connection = {
          execute: (query) => {
            queries.push(query.replace(/\s+/gu, " ").trim());
            return Effect.succeed([]);
          },
          executeRaw: (query) => {
            queries.push(query.replace(/\s+/gu, " ").trim());
            return Effect.succeed([]);
          },
          executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
          executeUnprepared: (query) => {
            queries.push(query.replace(/\s+/gu, " ").trim());
            return Effect.succeed([]);
          },
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };
        const captureSqlLayer = Layer.effect(
          SqlClient.SqlClient,
          SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer)),
        );

        const storeLayer = OperationalStorePostgres.pipe(
          Layer.provide([captureSqlLayer, WriterFenceOpen]),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            lastStripeEventCreated: 200,
            stripeCustomerId: "cus_1",
            stripeSubscriptionId: "sub_1",
            tier: "scale",
            workspaceId: "ws_pg_1",
          });
          const billingSql = queries.find((query) =>
            query.includes("INSERT INTO peal_workspace_billing"),
          );
          expect(billingSql).toContain(
            "WHERE peal_workspace_billing.last_stripe_event_created IS NULL OR excluded.last_stripe_event_created IS NULL OR excluded.last_stripe_event_created >= peal_workspace_billing.last_stripe_event_created",
          );

          const conflictExit = yield* Effect.exit(
            store.saveWebhookEndpoint({
              createdAtIso: "2026-01-01T00:00:00.000Z",
              events: ["post.published"],
              id: "wh_pg_1",
              revoked: false,
              secretCiphertext: "enc",
              url: "https://example.com/hook",
              workspaceId: "ws_pg_2",
            }),
          );
          expect(Exit.isFailure(conflictExit)).toBe(true);
          const webhookSql = queries.find((query) =>
            query.includes("INSERT INTO peal_webhook_endpoints"),
          );
          expect(webhookSql).toContain(
            "WHERE peal_webhook_endpoints.workspace_id = excluded.workspace_id",
          );

          const peekMissing = yield* store.peekOAuthState("st_1");
          expect(peekMissing).toBeNull();
          expect(queries.some((query) => query.includes("SELECT * FROM peal_oauth_states"))).toBe(
            true,
          );

          const consumeMismatch = yield* store.consumeOAuthState("st_1", {
            kind: "social",
            provider: "bluesky",
          });
          expect(consumeMismatch).toBeNull();
          const consumeSql = queries.find((query) =>
            query.includes("DELETE FROM peal_oauth_states"),
          );
          expect(consumeSql).toContain("AND kind =");
          expect(consumeSql).toContain("AND provider =");

          yield* store.recordAuditEvent({
            action: "webhook.queued.post.published",
            actorId: "system:publisher",
            actorKind: "system",
            actorLabel: "Publish Dispatcher",
            category: "workspace",
            createdAtIso: "2026-01-01T00:00:00.000Z",
            id: "aud_det_1",
            ipAddress: "internal",
            metadataJson: "{}",
            targetId: "post_1",
            workspaceId: "ws_pg_1",
          });
          const auditSql = queries.find((query) => query.includes("INSERT INTO peal_audit_events"));
          expect(auditSql).toContain("ON CONFLICT (id) DO NOTHING");
        }).pipe(Effect.provide(storeLayer));
      }),
  );

  it.effect(
    "releasePostgresAdvisoryLock retries pg_advisory_unlock_all and terminates backend when unlock stays broken (#12 #4)",
    () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        let unlockAllAttempts = 0;

        const makeMockSql = (failUnlockAllAlways: boolean) => {
          const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
          const runQuery = (query: string) => {
            const normalized = query.replace(/\s+/gu, " ").trim();
            calls.push(normalized);
            if (normalized.includes("pg_advisory_unlock(")) {
              return Effect.fail(makeSqlConnectionError("statement timeout during unlock"));
            }
            if (normalized.includes("pg_advisory_unlock_all()")) {
              unlockAllAttempts += 1;
              if (failUnlockAllAlways || unlockAllAttempts === 1) {
                return Effect.fail(makeSqlConnectionError("transient unlock_all error"));
              }
              return Effect.succeed([]);
            }
            return Effect.succeed([]);
          };
          const connection: Connection = {
            execute: runQuery,
            executeRaw: runQuery,
            executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
            executeUnprepared: runQuery,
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

        // Case 1: unlock fails, unlock_all fails once then succeeds -> no backend termination.
        const sql1 = yield* makeMockSql(false);
        const fiber1 = yield* Effect.forkChild(
          releasePostgresAdvisoryLock(sql1, (eff) => eff, "lock_a"),
        );
        yield* TestClock.adjust("50 millis");
        yield* Fiber.join(fiber1);
        expect(calls.filter((query) => query.includes("pg_advisory_unlock_all()"))).toHaveLength(2);
        expect(calls.some((query) => query.includes("pg_terminate_backend"))).toBe(false);

        // Case 2: unlock and unlock_all always fail -> terminates backend session.
        calls.length = 0;
        const sql2 = yield* makeMockSql(true);
        const fiber2 = yield* Effect.forkChild(
          releasePostgresAdvisoryLock(sql2, (eff) => eff, "lock_b"),
        );
        yield* TestClock.adjust("50 millis");
        yield* Fiber.join(fiber2);
        expect(calls.filter((query) => query.includes("pg_advisory_unlock_all()"))).toHaveLength(2);
        expect(
          calls.some((query) => query.includes("pg_terminate_backend(pg_backend_pid())")),
        ).toBe(true);
      }),
  );

  it.effect(
    "cleanupDeletedUserOperationalData retries deleteUserData and enqueues durable userCleanup fallback when retries exhaust (#12 #5)",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const userId = "usr_ghost_owner";
        const wsId = "ws_ghost_test";

        yield* store.upsertMembership({
          email: "ghost@example.com",
          mfaEnabled: false,
          name: "Ghost Owner",
          role: "owner",
          userId,
          workspaceId: wsId,
        });

        let attempts = 0;
        let failDeletes = true;
        const flakyStore: typeof store = {
          ...store,
          deleteUserData: (id) =>
            Effect.suspend(() => {
              attempts += 1;
              if (failDeletes) {
                return Effect.fail(new OperationalStoreError({ reason: "DB blip" }));
              }
              return store.deleteUserData(id);
            }),
        };

        const cleanupFiber = yield* Effect.forkChild(
          cleanupDeletedUserOperationalData(flakyStore, userId),
        );
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(cleanupFiber);

        expect(attempts).toBe(4);
        const fallbackJob = yield* store.getJob(`user_cleanup_${userId}`);
        expect(fallbackJob).not.toBeNull();
        expect(fallbackJob?.kind).toBe("userCleanup");
        const ghostBefore = yield* store.getMembership(wsId, userId);
        expect(ghostBefore).not.toBeNull();

        // Once DB recovers, runUserCleanupOnce finishes purging the ghost owner row.
        failDeletes = false;
        yield* TestClock.adjust("20 seconds");
        const summary = yield* runUserCleanupOnce(10);
        expect(summary.cleanedUsers).toBe(1);
        expect(summary.failedCleanups).toBe(0);
        const ghostAfter = yield* store.getMembership(wsId, userId);
        expect(ghostAfter).toBeNull();
      }).pipe(Effect.provide([OperationalStoreMemory, PostHogServiceMemory])),
  );

  it.effect("keeps erasing a deleted account from PostHog however long PostHog is down", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const inner = yield* PostHogService;
      const userId = "usr_long_outage";
      const outage = { value: true };
      const run = runUserCleanupOnce().pipe(
        Effect.provideService(PostHogService, {
          ...inner,
          erasePerson: (id) =>
            Effect.suspend(() =>
              outage.value
                ? Effect.fail(new ErasureDeliveryFailed({ reason: "PostHog 503" }))
                : inner.erasePerson(id),
            ),
        }),
      );
      yield* recordUserCleanup(store, userId, 0);

      let failures = 0;
      for (let minute = 0; minute < 24 * 60; minute += 1) {
        failures += (yield* run).failedCleanups;
        yield* TestClock.adjust("1 minute");
      }
      expect(failures).toBeGreaterThan(10);

      outage.value = false;
      yield* TestClock.adjust("1 hour");
      expect((yield* run).cleanedUsers).toBe(1);
      const erased = yield* inner.getErasures;
      expect(erased).toContain(userId);
    }).pipe(Effect.provide([OperationalStoreMemory, PostHogServiceMemory])),
  );

  it.effect(
    "OperationalStorePostgres checks & migrates oauth_client_id on boot, preserves it via COALESCE, and scopes stampMissingXClientId",
    () =>
      Effect.gen(function* () {
        const queries: string[] = [];
        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const runQuery = (query: string) => {
          const normalized = query.replace(/\s+/gu, " ").trim();
          queries.push(normalized);
          // Simulate an existing DB that has all prior columns except oauth_client_id -> ready: false
          if (normalized.includes("AS ready")) {
            return Effect.succeed([{ ready: false }]);
          }
          if (normalized.includes("INSERT INTO peal_oauth_tokens")) {
            return Effect.succeed([{ account_ref_id: "soc_x_pg_1" }]);
          }
          return Effect.succeed([]);
        };
        const connection: Connection = {
          execute: runQuery,
          executeRaw: runQuery,
          executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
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

        const storeLayer = OperationalStorePostgres.pipe(
          Layer.provide([sqlLayer, WriterFenceOpen]),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;

          const readySql = queries.find((query) => query.includes("AS ready"));
          expect(readySql).toContain("column_name = 'oauth_client_id'");

          const createSql = queries.find((query) =>
            query.includes("CREATE TABLE IF NOT EXISTS peal_oauth_tokens"),
          );
          expect(createSql).toContain("oauth_client_id TEXT");

          const alterSql = queries.find(
            (query) =>
              query.includes("ALTER TABLE peal_oauth_tokens") &&
              query.includes("ADD COLUMN IF NOT EXISTS oauth_client_id TEXT"),
          );
          expect(alterSql).toBeDefined();

          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "v1:a.b",
            accountKind: "social",
            accountRefId: "soc_x_pg_1",
            expiresAtMs: null,
            externalAccountId: "ext_x_1",
            handle: "@x1",
            loginCustomerId: null,
            oauthClientId: null,
            platform: "x",
            providerUserId: null,
            refreshTokenCiphertext: "v1:c.d",
            scopes: "tweet.read tweet.write offline.access",
            serviceUrl: null,
            workspaceId: "ws_pg_oauth",
            xAnalyticsOptIn: false,
          });
          const upsertSql = queries.find((query) =>
            query.includes("INSERT INTO peal_oauth_tokens"),
          );
          expect(upsertSql).toContain(
            "oauth_client_id = COALESCE(excluded.oauth_client_id, peal_oauth_tokens.oauth_client_id)",
          );

          yield* store.stampMissingXClientId("ws_pg_oauth", "byo_stamp_1");
          const stampSql = queries.find(
            (query) =>
              query.includes("UPDATE peal_oauth_tokens") &&
              query.includes("oauth_client_id IS NULL"),
          );
          expect(stampSql).toContain("account_kind = 'social'");
          expect(stampSql).toContain("platform = 'x'");
          expect(stampSql).toContain("oauth_client_id IS NULL");
        }).pipe(Effect.provide(storeLayer));

        // Verify matching COALESCE + stampMissingXClientId behavior in OperationalStoreMemory
        yield* Effect.gen(function* () {
          const mem = yield* OperationalStore;
          yield* mem.saveEncryptedToken({
            accessTokenCiphertext: "v1:1.2",
            accountKind: "social",
            accountRefId: "soc_x_mem_1",
            expiresAtMs: null,
            externalAccountId: "ext_mem_1",
            handle: "@mem1",
            loginCustomerId: null,
            oauthClientId: "byo_mem_1",
            platform: "x",
            providerUserId: null,
            refreshTokenCiphertext: null,
            scopes: "tweet.read",
            serviceUrl: null,
            workspaceId: "ws_mem_1",
            xAnalyticsOptIn: false,
          });
          yield* mem.saveEncryptedToken({
            accessTokenCiphertext: "v1:3.4",
            accountKind: "social",
            accountRefId: "soc_x_mem_1",
            expiresAtMs: null,
            externalAccountId: "ext_mem_1",
            handle: "@mem1",
            loginCustomerId: null,
            oauthClientId: null,
            platform: "x",
            providerUserId: null,
            refreshTokenCiphertext: null,
            scopes: "tweet.read",
            serviceUrl: null,
            workspaceId: "ws_mem_1",
            xAnalyticsOptIn: false,
          });
          expect((yield* mem.getEncryptedToken("soc_x_mem_1"))?.oauthClientId).toBe("byo_mem_1");

          yield* mem.saveEncryptedToken({
            accessTokenCiphertext: "v1:5.6",
            accountKind: "social",
            accountRefId: "soc_x_mem_null",
            expiresAtMs: null,
            externalAccountId: "ext_mem_2",
            handle: "@mem2",
            loginCustomerId: null,
            oauthClientId: null,
            platform: "x",
            providerUserId: null,
            refreshTokenCiphertext: null,
            scopes: "tweet.read",
            serviceUrl: null,
            workspaceId: "ws_mem_1",
            xAnalyticsOptIn: false,
          });
          yield* mem.saveEncryptedToken({
            accessTokenCiphertext: "v1:7.8",
            accountKind: "social",
            accountRefId: "soc_li_mem_null",
            expiresAtMs: null,
            externalAccountId: "ext_mem_3",
            handle: "@mem3",
            loginCustomerId: null,
            oauthClientId: null,
            platform: "linkedin",
            providerUserId: null,
            refreshTokenCiphertext: null,
            scopes: "openid",
            serviceUrl: null,
            workspaceId: "ws_mem_1",
            xAnalyticsOptIn: false,
          });
          yield* mem.stampMissingXClientId("ws_mem_1", "plat_mem_1");
          expect((yield* mem.getEncryptedToken("soc_x_mem_null"))?.oauthClientId).toBe(
            "plat_mem_1",
          );
          expect((yield* mem.getEncryptedToken("soc_x_mem_1"))?.oauthClientId).toBe("byo_mem_1");
          expect((yield* mem.getEncryptedToken("soc_li_mem_null"))?.oauthClientId).toBeNull();
        }).pipe(Effect.provide(OperationalStoreMemory));
      }),
  );
});
