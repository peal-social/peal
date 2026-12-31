import { describe, expect, test } from "bun:test";
import { PgClient } from "@effect/sql-pg";
import {
  ConnectAdAccount,
  CreateWorkspace,
  Forbidden,
  NotSignedIn,
  PealApi,
  SignInCheckUnavailable,
} from "@peal/domain";
import { AdAccountId, ApiKeyId, MediaAssetId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import type {
  EncryptedOAuthTokenRecord,
  OperationalStoreShape,
} from "../src/db/OperationalStoreTypes.ts";
import type { PlatformStoreShape } from "../src/db/PlatformStore.ts";
import { PlatformStore, PlatformStoreError, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import {
  MetaDataDeletionRoutes,
  signMetaSignedRequest,
} from "../src/http/MetaDataDeletionRoutes.ts";
import { OAuthConnectRoutes } from "../src/http/OAuthConnectRoutes.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import type { MediaStorageShape } from "../src/media/MediaStorage.ts";
import {
  MediaStorage,
  MediaStorageLive,
  MediaStorageMemory,
  MediaStorageUnavailableError,
} from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { syncIdleAdAccount, waitForCurrentBudget } from "./support/adBudget.ts";
import { breakableStore } from "./support/breakable-store.ts";
import { storedPostsHolding } from "./support/stored-posts.ts";

const ErrorEnvelopeSchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
  }),
});

const IdEnvelopeSchema = Schema.Struct({
  data: Schema.Struct({
    id: Schema.String,
  }),
});

const UsageEnvelopeSchema = Schema.Struct({
  data: Schema.Struct({
    dlqCount: Schema.Int,
    postsPublishedThisMonth: Schema.Int,
    profilesCount: Schema.Int,
  }),
});

const makeTokenRecord = (input: {
  readonly accountKind: "ad" | "social";
  readonly accountRefId: string;
  readonly platform: string;
  readonly providerUserId?: string | null;
  readonly workspaceId: string;
}): EncryptedOAuthTokenRecord => ({
  accessTokenCiphertext: "enc_synthetic_token",
  accountKind: input.accountKind,
  accountRefId: input.accountRefId,
  expiresAtMs: null,
  externalAccountId: `ext_${input.accountRefId}`,
  handle: `@${input.accountRefId}`,
  loginCustomerId: null,
  platform: input.platform,
  providerUserId: input.providerUserId ?? null,
  refreshTokenCiphertext: null,
  scopes: "basic",
  serviceUrl: null,
  workspaceId: input.workspaceId,
  xAnalyticsOptIn: false,
});

const makeSqlCaptureLayer = () => {
  const queries: string[] = [];
  const makeSqlConnectionError = (message: string) =>
    new SqlError.SqlError({
      reason: new SqlError.ConnectionError({
        cause: new Error(message),
        message,
      }),
    });
  const unsupported = Effect.fail(makeSqlConnectionError("Unsupported"));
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

  const sqlLayer = Layer.effect(
    SqlClient.SqlClient,
    SqlClient.make({
      acquirer: Effect.succeed(connection),
      compiler: PgClient.makeCompiler(),
      driver: "pg",
      spanAttributes: [],
    }).pipe(Effect.provide(Reactivity.layer)),
  );

  return { queries, sqlLayer };
};

const makeHarness = (overrides?: {
  readonly metaAppSecret?: Redacted.Redacted<string>;
  /** The posts every workspace's stored list holds. */
  readonly storedPosts?: Readonly<Record<string, Schema.Json>>;
  readonly wrapMediaStorage?: (inner: MediaStorageShape) => MediaStorageShape;
  readonly wrapOpStore?: (inner: OperationalStoreShape) => OperationalStoreShape;
  readonly wrapPealClient?: (inner: typeof PealApi.Client.Service) => typeof PealApi.Client.Service;
  readonly wrapPlatformStore?: (inner: PlatformStoreShape) => PlatformStoreShape;
}) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const basePlatformStore = yield* PlatformStore;
    const platformStore = overrides?.wrapPlatformStore?.(basePlatformStore) ?? basePlatformStore;
    const mediaStorage = yield* MediaStorage;
    const baseOpStore = yield* OperationalStore;
    const opStore =
      overrides?.wrapOpStore !== undefined ? overrides.wrapOpStore(baseOpStore) : baseOpStore;

    const wsA = WorkspaceId.make("ws_sec_a");
    const wsB = WorkspaceId.make("ws_sec_b");

    yield* auth.registerSession({
      email: "owner-a@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: "sess_owner_a",
      userId: UserId.make("usr_owner_a"),
      workspaceId: wsA,
    });
    yield* auth.registerSession({
      email: "approver-a@peal.example",
      emailVerified: true,
      role: "approver",
      secondFactor: true,
      token: "sess_approver_a",
      userId: UserId.make("usr_approver_a"),
      workspaceId: wsA,
    });
    yield* auth.registerSession({
      email: "owner-b@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: "sess_owner_b",
      userId: UserId.make("usr_owner_b"),
      workspaceId: wsB,
    });
    yield* auth.registerSession({
      email: "owner-a@peal.example",
      emailVerified: true,
      secondFactor: true,
      token: "sess_person_a",
      userId: UserId.make("usr_owner_a"),
    });

    // API keys with distinct scopes
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_ro_owner"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read"],
      secret: "sk_test_synthetic_ro",
      userId: UserId.make("usr_owner_a"),
      workspaceId: wsA,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_write_only"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:write"],
      secret: "sk_test_synthetic_write_only",
      userId: UserId.make("usr_owner_a"),
      workspaceId: wsA,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_rw_owner"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "workspace:write"],
      secret: "sk_test_synthetic_rw",
      userId: UserId.make("usr_owner_a"),
      workspaceId: wsA,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_publish"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "workspace:write", "workspace:publish"],
      secret: "sk_test_synthetic_pub",
      userId: UserId.make("usr_owner_a"),
      workspaceId: wsA,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_ads"),
      revoked: false,
      role: "editor",
      scopes: ["workspace:read", "ads:read", "ads:propose"],
      secret: "sk_test_synthetic_ads",
      userId: UserId.make("usr_editor_a"),
      workspaceId: wsA,
    });

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory({ currentDailyBudgetCents: 3_000 });
    const runtime = makePealRuntimeInMemory();

    const baseInfra = Layer.mergeAll(
      Layer.succeed(AuthService, auth),
      Layer.succeed(PlatformStore, platformStore),
      Layer.succeed(OperationalStore, opStore),
      Layer.succeed(MediaStorage, overrides?.wrapMediaStorage?.(mediaStorage) ?? mediaStorage),
      MailerMemory,
      PostHogServiceMemory,
      PublicHttpFake(() => ({ body: "{}", status: 200 })),
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        ...(overrides?.metaAppSecret !== undefined
          ? { metaAppSecret: Option.some(overrides.metaAppSecret) }
          : {}),
      }),
    );

    const infra = Layer.mergeAll(baseInfra, TokenVaultLive.pipe(Layer.provide(baseInfra)));

    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(infra));

    const baseRuntime = Layer.mergeAll(
      infra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const wrapPealClient = overrides?.wrapPealClient;
    const runtimeWithPosts =
      overrides?.storedPosts !== undefined
        ? Layer.mergeAll(
            baseRuntime,
            storedPostsHolding(overrides.storedPosts).pipe(Layer.provide(baseRuntime)),
          )
        : baseRuntime;
    const runtimeWithAuth =
      wrapPealClient !== undefined
        ? Layer.mergeAll(
            runtimeWithPosts,
            Layer.effect(
              PealApi.Client,
              Effect.map(PealApi.Client, (inner) => wrapPealClient(inner)),
            ).pipe(Layer.provide(baseRuntime)),
          )
        : runtimeWithPosts;

    const routesLayer = Layer.mergeAll(
      PealServerRoutes,
      OAuthConnectRoutes,
      MetaDataDeletionRoutes,
    ).pipe(Layer.provide(runtimeWithAuth));
    const { dispose, handler } = HttpRouter.toWebHandler(routesLayer);

    return { baseOpStore, dispose, handler, opStore, platformStore, runtimeWithAuth, wsA, wsB };
  }).pipe(
    Effect.provide([
      AuthServiceMemory,
      MediaStorageMemory,
      PlatformStoreMemory,
      OperationalStoreMemory,
      ServerConfigTest({}),
    ]),
  );

describe("PR-03 — Public REST workspace isolation, API key scopes, BYO X billing safety & route fixes", () => {
  test("D2: deleteEncryptedToken & TokenVault.deleteCredential enforce workspace isolation in Memory and Postgres SQL", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const vault = yield* TokenVault;

        yield* store.saveEncryptedToken(
          makeTokenRecord({
            accountKind: "social",
            accountRefId: "soc_victim_1",
            platform: "linkedin",
            workspaceId: "ws_victim",
          }),
        );

        // Wrong workspace cannot delete victim's token via store or vault
        yield* store.deleteEncryptedToken({
          workspaceId: "ws_attacker",
          accountRefId: "soc_victim_1",
        });
        const afterStoreWrongWs = yield* store.getEncryptedToken("soc_victim_1");
        expect(afterStoreWrongWs?.workspaceId).toBe("ws_victim");

        yield* vault.deleteCredential("ws_attacker", "soc_victim_1");
        const afterVaultWrongWs = yield* store.getEncryptedToken("soc_victim_1");
        expect(afterVaultWrongWs?.workspaceId).toBe("ws_victim");

        // Owning workspace CAN delete its own token
        yield* vault.deleteCredential("ws_victim", "soc_victim_1");
        const afterOwnerDelete = yield* store.getEncryptedToken("soc_victim_1");
        expect(afterOwnerDelete).toBeNull();

        return true;
      }).pipe(
        Effect.provide([
          OperationalStoreMemory,
          TokenVaultLive.pipe(Layer.provide([OperationalStoreMemory, ServerConfigTest({})])),
        ]),
      ),
    );
    expect(result).toBe(true);

    // Postgres SQL must filter by BOTH workspace_id AND account_ref_id
    const { queries, sqlLayer } = makeSqlCaptureLayer();
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* store.deleteEncryptedToken({ workspaceId: "ws_pg_owner", accountRefId: "ad_pg_1" });
      }).pipe(Effect.provide(OperationalStorePostgres.pipe(Layer.provide(sqlLayer)))),
    );
    const deleteSql = queries.find((query) => query.includes("DELETE FROM peal_oauth_tokens"));
    expect(deleteSql).toBeDefined();
    expect(deleteSql).toContain("WHERE workspace_id = $1 AND account_ref_id = $2");
  });

  test("D2: DELETE /v1/ads/connections/:id runs DisconnectAdAccount first and blocks cross-tenant & non-owner token deletion", async () => {
    const { baseOpStore, dispose, handler, runtimeWithAuth, wsA } =
      await Effect.runPromise(makeHarness());
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Tenant A",
              ownerId: UserId.make("usr_owner_a"),
              slug: "tenant-a",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsA,
            }),
            { headers: { authorization: "Bearer sess_person_a" } },
          );
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: AdAccountId.make("ad_meta_a"),
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "Tenant A Meta Ads",
              externalAccountId: "act_1001",
              network: "meta",
              vaultRef: `vault:${wsA}:ad_meta_a`,
              workspaceId: wsA,
            }),
            { headers: { authorization: "Bearer sess_owner_a" } },
          );
        }).pipe(Effect.provide(runtimeWithAuth)),
      );

      await Effect.runPromise(
        Effect.all(
          [
            baseOpStore.saveEncryptedToken(
              makeTokenRecord({
                accountKind: "ad",
                accountRefId: "ad_meta_a",
                platform: "meta",
                workspaceId: wsA,
              }),
            ),
            baseOpStore.saveEncryptedToken(
              makeTokenRecord({
                accountKind: "social",
                accountRefId: "soc_linkedin_a",
                platform: "linkedin",
                workspaceId: wsA,
              }),
            ),
          ],
          { concurrency: 1 },
        ),
      );

      // Workspace B owner attempting to delete Workspace A's ad or social token -> 404, tokens intact!
      const crossAd = await handler(
        new Request("https://api.peal.example/v1/ads/connections/ad_meta_a", {
          headers: { authorization: "Bearer sess_owner_b" },
          method: "DELETE",
        }),
      );
      expect(crossAd.status).toBe(404);
      expect(
        (await Effect.runPromise(baseOpStore.getEncryptedToken("ad_meta_a")))?.workspaceId,
      ).toBe(wsA);

      const crossSocial = await handler(
        new Request("https://api.peal.example/v1/ads/connections/soc_linkedin_a", {
          headers: { authorization: "Bearer sess_owner_b" },
          method: "DELETE",
        }),
      );
      expect(crossSocial.status).toBe(404);
      expect(
        (await Effect.runPromise(baseOpStore.getEncryptedToken("soc_linkedin_a")))?.workspaceId,
      ).toBe(wsA);

      // Workspace A approver (non-owner) -> 403 FORBIDDEN_SCOPE, token intact
      const approverRes = await handler(
        new Request("https://api.peal.example/v1/ads/connections/ad_meta_a", {
          headers: { authorization: "Bearer sess_approver_a" },
          method: "DELETE",
        }),
      );
      expect(approverRes.status).toBe(403);
      expect(
        Schema.decodeUnknownSync(ErrorEnvelopeSchema)(await approverRes.json()).error.code,
      ).toBe("FORBIDDEN_SCOPE");
      expect(
        (await Effect.runPromise(baseOpStore.getEncryptedToken("ad_meta_a")))?.workspaceId,
      ).toBe(wsA);

      // Workspace A owner disconnecting a social token (not an ad account) -> 404, social token intact
      const wrongKind = await handler(
        new Request("https://api.peal.example/v1/ads/connections/soc_linkedin_a", {
          headers: { authorization: "Bearer sess_owner_a" },
          method: "DELETE",
        }),
      );
      expect(wrongKind.status).toBe(404);
      expect(
        (await Effect.runPromise(baseOpStore.getEncryptedToken("soc_linkedin_a")))?.workspaceId,
      ).toBe(wsA);

      // Workspace A owner disconnecting its own connected ad account -> 200 and token deleted
      const ownDisconnect = await handler(
        new Request("https://api.peal.example/v1/ads/connections/ad_meta_a", {
          headers: { authorization: "Bearer sess_owner_a" },
          method: "DELETE",
        }),
      );
      expect(ownDisconnect.status).toBe(200);
      expect(await Effect.runPromise(baseOpStore.getEncryptedToken("ad_meta_a"))).toBeNull();
    } finally {
      await dispose();
    }
  });

  test("D6: REST routes enforce API key scopes (read-only gets 403 on write routes; write-only gets 403 on read routes; properly scoped keys succeed)", async () => {
    const { dispose, handler, platformStore, wsA } = await Effect.runPromise(makeHarness());
    try {
      const roHeaders = {
        authorization: "Bearer sk_test_synthetic_ro",
        "content-type": "application/json",
      };
      const rwHeaders = {
        authorization: "Bearer sk_test_synthetic_rw",
        "content-type": "application/json",
      };
      const writeOnlyHeaders = {
        authorization: "Bearer sk_test_synthetic_write_only",
        "content-type": "application/json",
      };
      const pubHeaders = {
        authorization: "Bearer sk_test_synthetic_pub",
        "content-type": "application/json",
      };

      // Seed a profile, connect session, and DLQ entry so endpoints reach auth checks cleanly
      const createProfOk = await handler(
        new Request("https://api.peal.example/v1/profiles", {
          body: JSON.stringify({ displayName: "Scoped Profile", externalId: "ext_scoped_1" }),
          headers: rwHeaders,
          method: "POST",
        }),
      );
      expect(createProfOk.status).toBe(200);
      const profileId = Schema.decodeUnknownSync(IdEnvelopeSchema)(await createProfOk.json()).data
        .id;

      await Effect.runPromise(
        platformStore.quarantineWebhookDelivery({
          attempts: 3,
          deliveryId: "whd_scope_1",
          endpointId: "ep_scope_1",
          endpointUrl: "https://hooks.example.com/peal",
          eventId: "evt_scope_1",
          eventType: "post.published",
          lastError: "500",
          lastStatusCode: 500,
          payloadJson: "{}",
          workspaceId: wsA,
        }),
      );

      // Read-only key succeeds on read routes
      const listProfilesOk = await handler(
        new Request("https://api.peal.example/v1/profiles", { headers: roHeaders }),
      );
      expect(listProfilesOk.status).toBe(200);
      const usageOk = await handler(
        new Request("https://api.peal.example/v1/usage", { headers: roHeaders }),
      );
      expect(usageOk.status).toBe(200);
      const usage = Schema.decodeUnknownSync(UsageEnvelopeSchema)(await usageOk.json()).data;
      expect(usage).toMatchObject({ dlqCount: 1, profilesCount: 1 });

      // Write-only key (without workspace:read) gets 403 on read routes
      for (const path of ["/v1/profiles", "/v1/usage", "/v1/analytics/posts"]) {
        const response = await handler(
          new Request(`https://api.peal.example${path}`, { headers: writeOnlyHeaders }),
        );
        expect(response.status).toBe(403);
        expect(
          Schema.decodeUnknownSync(ErrorEnvelopeSchema)(await response.json()).error.code,
        ).toBe("FORBIDDEN_SCOPE");
      }

      // Read-only key gets 403 FORBIDDEN_SCOPE on EVERY write/publish route
      const writeAttempts: readonly [string, string, unknown?][] = [
        ["POST", "/v1/profiles", { displayName: "Blocked", externalId: "ext_blocked" }],
        ["PUT", "/v1/profiles/by-external/ext_blocked", { displayName: "Blocked" }],
        [
          "POST",
          "/v1/connect-sessions",
          { platform: "instagram", profileId, redirectUrl: "https://app.example.com/cb" },
        ],
        ["POST", "/v1/connect-sessions/cs_any/finalize", { selectedAccountIds: ["acc_1"] }],
        [
          "POST",
          "/v1/connections/bluesky/app-password",
          { appPassword: "abcd-efgh-ijkl-mnop", identifier: "alice.bsky.social", profileId },
        ],
        ["POST", "/v1/media/uploads", { byteSize: 1024, fileName: "a.png", mimeType: "image/png" }],
        ["POST", "/v1/media/uploads/med_any/parts/resign", { partNumbers: [1] }],
        ["POST", "/v1/media/uploads/med_any/complete", { parts: [] }],
        ["DELETE", "/v1/media/uploads/med_any"],
        [
          "POST",
          "/v1/media/from-url",
          { fileName: "a.png", sourceUrl: "https://cdn.example.com/a.png" },
        ],
        ["POST", "/v1/posts/post_1/targets/tgt_1/retry"],
        ["POST", "/v1/webhooks/endpoints/ep_scope_1/test", { eventType: "post.published" }],
        ["POST", "/v1/webhooks/endpoints/ep_scope_1/deliveries/whd_scope_1/replay"],
      ];

      for (const [method, path, body] of writeAttempts) {
        const response = await handler(
          new Request(`https://api.peal.example${path}`, {
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            headers: roHeaders,
            method,
          }),
        );
        expect(response.status).toBe(403);
        expect(
          Schema.decodeUnknownSync(ErrorEnvelopeSchema)(await response.json()).error.code,
        ).toBe("FORBIDDEN_SCOPE");
      }

      // retryPostTarget requires workspace:publish (workspace:write alone is rejected with 403)
      const retryWriteOnly = await handler(
        new Request("https://api.peal.example/v1/posts/post_1/targets/tgt_1/retry", {
          headers: rwHeaders,
          method: "POST",
        }),
      );
      expect(retryWriteOnly.status).toBe(403);

      // retryPostTarget with workspace:publish reaches handler logic (200/404 depending on post)
      const retryPub = await handler(
        new Request("https://api.peal.example/v1/posts/post_1/targets/tgt_1/retry", {
          headers: pubHeaders,
          method: "POST",
        }),
      );
      expect(retryPub.status).not.toBe(403);

      // Properly scoped owner write key succeeds on connect session + media upload + replay
      const connectOk = await handler(
        new Request("https://api.peal.example/v1/connect-sessions", {
          body: JSON.stringify({
            platform: "instagram",
            profileId,
            redirectUrl: "https://app.example.com/cb",
          }),
          headers: rwHeaders,
          method: "POST",
        }),
      );
      expect(connectOk.status).toBe(200);

      const uploadOk = await handler(
        new Request("https://api.peal.example/v1/media/uploads", {
          body: JSON.stringify({ byteSize: 1024, fileName: "ok.png", mimeType: "image/png" }),
          headers: rwHeaders,
          method: "POST",
        }),
      );
      expect(uploadOk.status).toBe(200);

      const replayOk = await handler(
        new Request(
          "https://api.peal.example/v1/webhooks/endpoints/ep_scope_1/deliveries/whd_scope_1/replay",
          {
            headers: rwHeaders,
            method: "POST",
          },
        ),
      );
      expect(replayOk.status).toBe(200);

      // Non-owner human session (approver) cannot reject/rollback ad Change Sheets or start ad connect
      const approverAdConnect = await handler(
        new Request("https://api.peal.example/v1/ads/connections/sessions", {
          body: JSON.stringify({ network: "meta", redirectUrl: "https://app.example.com/cb" }),
          headers: {
            authorization: "Bearer sess_approver_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(approverAdConnect.status).toBe(403);

      const approverRollback = await handler(
        new Request("https://api.peal.example/v1/ads/change-sheets/acs_any/rollback", {
          headers: { authorization: "Bearer sess_approver_a" },
          method: "POST",
        }),
      );
      expect(approverRollback.status).toBe(403);
    } finally {
      await dispose();
    }
  });

  test("D10: saving/deleting BYO X app uses setByoXAppConfigured and preserves paid plan tier & Stripe IDs even when billing reads fail", async () => {
    const { baseOpStore, dispose, handler, wsA } = await Effect.runPromise(
      makeHarness({
        wrapOpStore: (inner) => ({
          ...inner,
          getWorkspaceBilling: () =>
            Effect.fail(new OperationalStoreError({ reason: "simulated billing read outage" })),
        }),
      }),
    );

    try {
      await Effect.runPromise(
        baseOpStore.upsertWorkspaceBilling({
          billingEnabled: true,
          byoXAppConfigured: false,
          lastStripeEventCreated: 1_750_000_000,
          stripeCustomerId: "cus_test_synthetic_paid",
          stripeSubscriptionId: "sub_test_synthetic_paid",
          tier: "agency",
          workspaceId: wsA,
        }),
      );

      // PUT BYO X app while getWorkspaceBilling fails must NOT overwrite tier or Stripe IDs!
      const putRes = await handler(
        new Request(`https://api.peal.example/api/oauth/${wsA}/social/x/byo-app`, {
          body: JSON.stringify({
            clientId: "byo_x_client_paid",
            clientSecret: "byo_x_secret_synthetic_value",
          }),
          headers: {
            authorization: "Bearer sess_owner_a",
            "content-type": "application/json",
          },
          method: "PUT",
        }),
      );
      expect(putRes.status).toBe(200);

      const afterPut = await Effect.runPromise(baseOpStore.getWorkspaceBilling(wsA));
      expect(afterPut).toEqual({
        billingEnabled: true,
        byoXAppConfigured: true,
        freeAllowanceTaken: false,
        lastStripeEventCreated: 1_750_000_000,
        stripeCustomerId: "cus_test_synthetic_paid",
        stripeSubscriptionId: "sub_test_synthetic_paid",
        tier: "agency",
        workspaceId: wsA,
      });

      // DELETE BYO X app flips only byoXAppConfigured back to false
      const delRes = await handler(
        new Request(`https://api.peal.example/api/oauth/${wsA}/social/x/byo-app`, {
          headers: { authorization: "Bearer sess_owner_a" },
          method: "DELETE",
        }),
      );
      expect(delRes.status).toBe(200);

      const afterDel = await Effect.runPromise(baseOpStore.getWorkspaceBilling(wsA));
      expect(afterDel).toEqual({
        billingEnabled: true,
        byoXAppConfigured: false,
        freeAllowanceTaken: false,
        lastStripeEventCreated: 1_750_000_000,
        stripeCustomerId: "cus_test_synthetic_paid",
        stripeSubscriptionId: "sub_test_synthetic_paid",
        tier: "agency",
        workspaceId: wsA,
      });
    } finally {
      await dispose();
    }

    // Postgres SQL must only update byo_x_app_configured + updated_at on conflict
    const { queries, sqlLayer } = makeSqlCaptureLayer();
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* store.setByoXAppConfigured("ws_pg_byo", true);
      }).pipe(Effect.provide(OperationalStorePostgres.pipe(Layer.provide(sqlLayer)))),
    );
    const byoSql = queries.find((query) => query.includes("INSERT INTO peal_workspace_billing"));
    expect(byoSql).toBeDefined();
    expect(byoSql).toContain(
      "ON CONFLICT (workspace_id) DO UPDATE SET byo_x_app_configured = excluded.byo_x_app_configured, updated_at = now()",
    );
    expect(byoSql).not.toContain("tier = excluded.tier");
    expect(byoSql).not.toContain("stripe_customer_id = excluded.stripe_customer_id");
  });

  test("a1 seen-outside: approveAdChangeSheet refuses approval with 503 when WorkspaceAds spend view cannot be read", async () => {
    let failAdsView = false;
    const { dispose, handler, platformStore, runtimeWithAuth, wsA } = await Effect.runPromise(
      makeHarness({
        wrapPealClient: (inner) => ({
          ...inner,
          WorkspaceAds: {
            ...inner.WorkspaceAds,
            get: (key, options) =>
              failAdsView
                ? Effect.fail(new Forbidden({ reason: "simulated ads view read failure" }))
                : inner.WorkspaceAds.get(key, options),
          },
        }),
      }),
    );

    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: AdAccountId.make("ad_spend_1"),
              currency: "USD",
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "Spend Guard Ads",
              externalAccountId: "act_spend_1",
              network: "meta",
              vaultRef: `vault:${wsA}:ad_spend_1`,
              workspaceId: wsA,
            }),
            { headers: { authorization: "Bearer sess_owner_a" } },
          );
          yield* syncIdleAdAccount(wsA, AdAccountId.make("ad_spend_1"));
        }).pipe(Effect.provide(runtimeWithAuth)),
      );

      // Owner configures safety ceiling on ad_spend_1
      const safetyRes = await handler(
        new Request("https://api.peal.example/v1/ads/accounts/ad_spend_1", {
          body: JSON.stringify({
            currency: "USD",
            dailyBudgetCapMinorUnits: 5_000,
            enableWrites: true,
            monthlySpendCeilingMinorUnits: 200_000,
          }),
          headers: {
            authorization: "Bearer sess_owner_a",
            "content-type": "application/json",
          },
          method: "PATCH",
        }),
      );
      expect(safetyRes.status).toBe(200);

      // Agent proposes budget change
      const propRes = await handler(
        new Request("https://api.peal.example/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_spend_1",
            currency: "USD",
            currentDailyBudgetMinorUnits: 3_000,
            currentValue: "3000",
            field: "daily_budget",
            kind: "updateBudget",
            network: "meta",
            proposedDailyBudgetMinorUnits: 3_500,
            proposedValue: "3500",
            rationale: "Incremental budget update",
            targetRef: "cmp_spend_1",
          }),
          headers: {
            authorization: "Bearer sk_test_synthetic_ads",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(propRes.status).toBe(200);
      const sheetId = Schema.decodeUnknownSync(IdEnvelopeSchema)(await propRes.json()).data.id;

      // While WorkspaceAds.get fails, approval MUST be refused with 503 UPSTREAM_UNAVAILABLE
      failAdsView = true;
      const blockedApprove = await handler(
        new Request(`https://api.peal.example/v1/ads/change-sheets/${sheetId}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 3_500 }),
          headers: { authorization: "Bearer sess_owner_a", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(blockedApprove.status).toBe(503);
      expect(
        Schema.decodeUnknownSync(ErrorEnvelopeSchema)(await blockedApprove.json()).error.code,
      ).toBe("UPSTREAM_UNAVAILABLE");

      // Change sheet must remain pendingApproval (not approved!)
      const sheetAfterFail = await Effect.runPromise(platformStore.getAdChangeSheet(wsA, sheetId));
      expect(sheetAfterFail._tag).toBe("Some");
      if (sheetAfterFail._tag === "Some") {
        expect(sheetAfterFail.value.status).toBe("pendingApproval");
      }

      // Once WorkspaceAds.get recovers, approval succeeds
      failAdsView = false;
      // Peal reads the campaign's live budget before an owner can approve a change to it
      await waitForCurrentBudget(handler, {
        changeSheetUrl: `https://api.peal.example/v1/ads/change-sheets/${sheetId}`,
        token: "sess_owner_a",
      });
      const recoveredApprove = await handler(
        new Request(`https://api.peal.example/v1/ads/change-sheets/${sheetId}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 3_500 }),
          headers: { authorization: "Bearer sess_owner_a", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(recoveredApprove.status).toBe(200);
    } finally {
      await dispose();
    }
  });

  test("a store that fails is answered with a retryable 503 that tells nothing about it, on every route", async () => {
    const outage = { active: false };
    const { dispose, handler } = await Effect.runPromise(
      makeHarness({
        wrapPlatformStore: (inner) =>
          breakableStore(
            inner,
            () => outage.active,
            Effect.fail(new PlatformStoreError({ reason: "SqlError: SELECT secret" })),
          ),
      }),
    );
    const adAccount = {
      currency: "USD",
      dailyBudgetCapMinorUnits: 5_000,
      enableWrites: true,
      monthlySpendCeilingMinorUnits: 200_000,
    };
    const changeSheet = {
      adAccountId: "ad_unread",
      currency: "USD",
      currentValue: "3000",
      field: "daily_budget",
      kind: "updateBudget",
      network: "meta",
      proposedDailyBudgetMinorUnits: 3_500,
      proposedValue: "3500",
      rationale: "Synthetic",
      targetRef: "cmp_unread",
    };
    const profile = { displayName: "Synthetic", externalId: "ext_unread" };
    const session = {
      platform: "x",
      profileId: "prf_unread",
      redirectUrl: "https://customer.example/callback",
    };
    const upload = { byteSize: 1_000, fileName: "a.png", mimeType: "image/png" };
    const requests: readonly (readonly [string, string, Schema.Json?])[] = [
      ["GET", "/v1/profiles"],
      ["POST", "/v1/profiles", profile],
      ["GET", "/v1/profiles/prf_unread"],
      ["PUT", "/v1/profiles/by-external/ext_unread", { displayName: "Synthetic" }],
      ["POST", "/v1/connect-sessions", session],
      ["GET", "/v1/connect-sessions/cs_unread"],
      ["POST", "/v1/connect-sessions/cs_unread/finalize", { selectedAccountIds: ["soc_1"] }],
      ["POST", "/v1/media/uploads", upload],
      ["POST", "/v1/media/uploads", { ...upload, multipart: true }],
      ["POST", "/v1/media/uploads/med_unread/parts/resign", { partNumbers: [1] }],
      ["POST", "/v1/media/uploads/med_unread/complete", {}],
      ["DELETE", "/v1/media/uploads/med_unread"],
      ["GET", "/v1/analytics/posts"],
      ["GET", "/v1/analytics/posts?connectionId=soc_unread"],
      ["GET", "/v1/analytics/accounts"],
      ["GET", "/v1/analytics/ads"],
      ["GET", "/v1/analytics/delta"],
      ["GET", "/v1/analytics/timeseries?scope=organic&from=2026-12-01&to=2026-12-07"],
      ["GET", "/v1/analytics/timeseries?scope=paid&from=2026-12-01&to=2026-12-07"],
      ["GET", "/v1/usage"],
      ["POST", "/v1/webhooks/endpoints/whe_unread/deliveries/whd_unread/replay"],
      ["PATCH", "/v1/ads/accounts/ad_unread", adAccount],
      ["POST", "/v1/ads/change-sheets", changeSheet],
      ["GET", "/v1/ads/change-sheets/acs_unread"],
    ];

    try {
      outage.active = true;
      for (const [method, path, body] of requests) {
        const response = await handler(
          new Request(`https://api.peal.example${path}`, {
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            headers: { authorization: "Bearer sess_owner_a", "content-type": "application/json" },
            method,
          }),
        );
        const text = await response.text();
        expect({ method, path, status: response.status }).toEqual({ method, path, status: 503 });
        expect(text).toContain('"code":"UPSTREAM_UNAVAILABLE"');
        expect(text).toContain('"retryable":true');
        expect(text).not.toContain("SELECT");
      }

      // What isn't there is still not found once the store works.
      outage.active = false;
      const missing = await handler(
        new Request("https://api.peal.example/v1/profiles/prf_unread", {
          headers: { authorization: "Bearer sess_owner_a" },
        }),
      );
      expect(missing.status).toBe(404);
    } finally {
      await dispose();
    }
  });

  test("a webhook endpoint or a connected account that can't be read isn't answered as missing", async () => {
    const broken = new Set<string>();
    const { dispose, handler } = await Effect.runPromise(
      makeHarness({
        wrapOpStore: (inner) =>
          breakableStore(
            inner,
            (method) => broken.has(method),
            Effect.fail(new OperationalStoreError({ reason: "SqlError: SELECT secret" })),
          ),
      }),
    );
    const post = (path: string, body: Schema.Json) =>
      handler(
        new Request(`https://api.peal.example${path}`, {
          body: JSON.stringify(body),
          headers: { authorization: "Bearer sess_owner_a", "content-type": "application/json" },
          method: "POST",
        }),
      );

    try {
      const testWebhook = () => post("/v1/webhooks/endpoints/whe_unread/test", {});
      expect((await testWebhook()).status).toBe(404);
      broken.add("listActiveWebhookEndpoints");
      expect((await testWebhook()).status).toBe(503);
      broken.clear();

      const profile = Schema.decodeUnknownSync(IdEnvelopeSchema)(
        await (
          await post("/v1/profiles", { displayName: "Synthetic", externalId: "ext_finalize" })
        ).json(),
      );
      const session = Schema.decodeUnknownSync(IdEnvelopeSchema)(
        await (
          await post("/v1/connect-sessions", {
            platform: "x",
            profileId: profile.data.id,
            redirectUrl: "https://customer.example/callback",
          })
        ).json(),
      );
      const finalize = () =>
        post(`/v1/connect-sessions/${session.data.id}/finalize`, {
          selectedAccountIds: ["soc_unread"],
        });
      expect((await finalize()).status).toBe(409);
      broken.add("listWorkspaceTokens");
      expect((await finalize()).status).toBe(503);
    } finally {
      await dispose();
    }
  });

  test("a file storage that fails is retryable, and a file that can't be uploaded is not", async () => {
    const { dispose, handler } = await Effect.runPromise(
      makeHarness({
        wrapMediaStorage: (inner) => ({
          ...inner,
          initiateMultipartUpload: (input) =>
            input.mimeType === "video/mp4"
              ? Effect.fail(
                  new MediaStorageUnavailableError({ reason: "S3: AccessDenied for key" }),
                )
              : inner.initiateMultipartUpload(input),
        }),
      }),
    );
    const upload = (file: {
      readonly byteSize?: number;
      readonly mimeType: string;
      readonly multipart?: boolean;
    }) =>
      handler(
        new Request("https://api.peal.example/v1/media/uploads", {
          body: JSON.stringify({ byteSize: 1_000, fileName: "a", ...file }),
          headers: { authorization: "Bearer sess_owner_a", "content-type": "application/json" },
          method: "POST",
        }),
      );

    try {
      const failed = await upload({ mimeType: "video/mp4", multipart: true });
      expect(failed.status).toBe(503);
      expect(await failed.text()).not.toContain("AccessDenied");

      const refused = await upload({ byteSize: 9_000_000_000, mimeType: "image/png" });
      expect(refused.status).toBe(400);
    } finally {
      await dispose();
    }

    // Without credentials the storage can't sign anything, whatever file is asked for.
    const unsigned = await Effect.runPromise(
      Effect.gen(function* () {
        const storage = yield* MediaStorage;

        return yield* storage
          .presignUpload({
            byteSize: 1_000,
            filename: "a.png",
            mediaAssetId: MediaAssetId.make("med_unsigned"),
            mimeType: "image/png",
            workspaceId: WorkspaceId.make("ws_unsigned"),
          })
          .pipe(Effect.flip);
      }).pipe(
        Effect.provide(
          MediaStorageLive.pipe(
            Layer.provide(
              ServerConfigTest({ s3AccessKeyId: Option.none(), s3SecretAccessKey: Option.none() }),
            ),
          ),
        ),
      ),
    );
    expect(unsigned._tag).toBe("MediaStorageUnavailableError");
  });

  test("a domain call that couldn't run is retryable, and one without a caller asks them to sign in", async () => {
    const outage = { active: false };
    const failure = Effect.failSync(() =>
      outage.active
        ? new SignInCheckUnavailable({ reason: "synthetic outage" })
        : new NotSignedIn(),
    );
    const { dispose, handler } = await Effect.runPromise(
      makeHarness({
        wrapPealClient: (inner) => ({
          ...inner,
          DisconnectAdAccount: () => failure,
          RejectAdChange: () => failure,
        }),
      }),
    );
    const statuses = async () => {
      const headers = { authorization: "Bearer sess_owner_a", "content-type": "application/json" };
      const disconnected = await handler(
        new Request("https://api.peal.example/v1/ads/connections/ad_1", {
          headers,
          method: "DELETE",
        }),
      );
      const rejected = await handler(
        new Request("https://api.peal.example/v1/ads/change-sheets/acs_1/reject", {
          body: "{}",
          headers,
          method: "POST",
        }),
      );

      return [disconnected.status, rejected.status];
    };

    try {
      expect(await statuses()).toEqual([401, 401]);
      outage.active = true;
      expect(await statuses()).toEqual([503, 503]);
    } finally {
      await dispose();
    }
  });

  test("D12a: GET /v1/usage filters postsPublishedThisMonth to the current UTC month", async () => {
    const nowUtc = DateTime.makeUnsafe(Date.now());
    const nowParts = DateTime.toPartsUtc(nowUtc);
    const prevMonthYear = nowParts.month === 1 ? nowParts.year - 1 : nowParts.year;
    const prevMonth = nowParts.month === 1 ? 12 : nowParts.month - 1;
    const pad2 = (part: number) => String(part).padStart(2, "0");

    const currentMonthDate = DateTime.makeUnsafe(
      `${String(nowParts.year)}-${pad2(nowParts.month)}-01T12:00:00.000Z`,
    );
    const prevMonthDate = DateTime.makeUnsafe(
      `${String(prevMonthYear)}-${pad2(prevMonth)}-15T12:00:00.000Z`,
    );
    const prevYearSameMonthDate = DateTime.makeUnsafe(
      `${String(nowParts.year - 1)}-${pad2(nowParts.month)}-10T12:00:00.000Z`,
    );

    const post = (
      status: "draft" | "partialFailure" | "published",
      times: { readonly publishedAt?: DateTime.Utc; readonly scheduledAt?: DateTime.Utc },
    ) => ({
      partCount: 1,
      previewText: "Synthetic",
      ...(times.publishedAt !== undefined
        ? { publishedAt: DateTime.formatIso(times.publishedAt) }
        : {}),
      revision: 0,
      scheduledAt: times.scheduledAt !== undefined ? DateTime.formatIso(times.scheduledAt) : null,
      status,
      targetCount: 1,
    });
    const { dispose, handler } = await Effect.runPromise(
      makeHarness({
        storedPosts: {
          post_curr_draft: post("draft", { scheduledAt: currentMonthDate }),
          post_curr_partial: post("partialFailure", { publishedAt: currentMonthDate }),
          post_curr_pub: post("published", {
            publishedAt: currentMonthDate,
            scheduledAt: prevMonthDate,
          }),
          post_prev_month: post("published", {
            publishedAt: prevMonthDate,
            scheduledAt: prevMonthDate,
          }),
          post_prev_year: post("published", {
            publishedAt: prevYearSameMonthDate,
            scheduledAt: prevYearSameMonthDate,
          }),
        },
      }),
    );

    try {
      const response = await handler(
        new Request("https://api.peal.example/v1/usage", {
          headers: { authorization: "Bearer sk_test_synthetic_ro" },
        }),
      );
      expect(response.status).toBe(200);
      const body = Schema.decodeUnknownSync(UsageEnvelopeSchema)(await response.json());
      expect(body.data.postsPublishedThisMonth).toBe(2);
    } finally {
      await dispose();
    }
  });

  test("D12b: webhook DLQ replay propagates enqueue failure as 503 and releases claim so retry succeeds instead of 409", async () => {
    let failEnqueue = true;
    const { dispose, handler, platformStore, wsA } = await Effect.runPromise(
      makeHarness({
        wrapOpStore: (inner) => ({
          ...inner,
          enqueueJob: (job) =>
            failEnqueue
              ? Effect.fail(new OperationalStoreError({ reason: "simulated queue outage" }))
              : inner.enqueueJob(job),
        }),
      }),
    );

    try {
      await Effect.runPromise(
        platformStore.quarantineWebhookDelivery({
          attempts: 4,
          deliveryId: "whd_retry_err_1",
          endpointId: "ep_retry_1",
          endpointUrl: "https://hooks.example.com/peal",
          eventId: "evt_retry_1",
          eventType: "post.published",
          lastError: "503",
          lastStatusCode: 503,
          payloadJson: '{"ok":true}',
          workspaceId: wsA,
        }),
      );

      // First attempt fails while enqueueJob is down -> 503 UPSTREAM_UNAVAILABLE
      const first = await handler(
        new Request(
          "https://api.peal.example/v1/webhooks/endpoints/ep_retry_1/deliveries/whd_retry_err_1/replay",
          {
            headers: { authorization: "Bearer sk_test_synthetic_rw" },
            method: "POST",
          },
        ),
      );
      expect(first.status).toBe(503);
      expect(Schema.decodeUnknownSync(ErrorEnvelopeSchema)(await first.json()).error.code).toBe(
        "UPSTREAM_UNAVAILABLE",
      );

      // DLQ entry must NOT be marked replayed
      const dlqAfterFailure = await Effect.runPromise(
        platformStore.getWebhookDlqEntry({
          workspaceId: wsA,
          endpointId: "ep_retry_1",
          deliveryId: "whd_retry_err_1",
        }),
      );
      expect(dlqAfterFailure._tag).toBe("Some");
      if (dlqAfterFailure._tag === "Some") {
        expect(dlqAfterFailure.value.replayedAt).toBeNull();
      }

      // Retry after queue recovers -> 200 queued (not 409!)
      failEnqueue = false;
      const retry = await handler(
        new Request(
          "https://api.peal.example/v1/webhooks/endpoints/ep_retry_1/deliveries/whd_retry_err_1/replay",
          {
            headers: { authorization: "Bearer sk_test_synthetic_rw" },
            method: "POST",
          },
        ),
      );
      expect(retry.status).toBe(200);

      // Subsequent duplicate replay now returns 409 CONFLICT
      const duplicate = await handler(
        new Request(
          "https://api.peal.example/v1/webhooks/endpoints/ep_retry_1/deliveries/whd_retry_err_1/replay",
          {
            headers: { authorization: "Bearer sk_test_synthetic_rw" },
            method: "POST",
          },
        ),
      );
      expect(duplicate.status).toBe(409);
    } finally {
      await dispose();
    }
  });

  test("D12c: MetaDataDeletionRoutes returns 503 instead of confirmation_code when listing or deleting tokens fails", async () => {
    const metaSecret = "meta_synthetic_test_secret_12345";
    const signedRequest = await Effect.runPromise(
      signMetaSignedRequest({ issued_at: 1_797_000_200, user_id: "meta_uid_fail_999" }, metaSecret),
    );

    let failMode: "none" | "list_workspaces" | "list_tokens" | "delete_token" = "list_workspaces";

    const { baseOpStore, dispose, handler, wsA } = await Effect.runPromise(
      makeHarness({
        metaAppSecret: Redacted.make(metaSecret),
        wrapOpStore: (inner) => ({
          ...inner,
          deleteEncryptedToken: ({ workspaceId, accountRefId }) =>
            failMode === "delete_token"
              ? Effect.fail(new OperationalStoreError({ reason: "simulated delete outage" }))
              : inner.deleteEncryptedToken({ workspaceId, accountRefId }),
          listDistinctTokenWorkspaces: Effect.suspend(() =>
            failMode === "list_workspaces"
              ? Effect.fail(
                  new OperationalStoreError({ reason: "simulated list workspaces outage" }),
                )
              : inner.listDistinctTokenWorkspaces,
          ),
          listWorkspaceTokens: (workspaceId, accountKind, serverScope) =>
            failMode === "list_tokens"
              ? Effect.fail(new OperationalStoreError({ reason: "simulated list tokens outage" }))
              : inner.listWorkspaceTokens(workspaceId, accountKind, serverScope),
        }),
      }),
    );

    try {
      await Effect.runPromise(
        baseOpStore.saveEncryptedToken(
          makeTokenRecord({
            accountKind: "social",
            accountRefId: "soc_fb_meta_fail_1",
            platform: "facebook",
            providerUserId: "meta_uid_fail_999",
            workspaceId: wsA,
          }),
        ),
      );

      for (const mode of ["list_workspaces", "list_tokens", "delete_token"] as const) {
        failMode = mode;
        const delRes = await handler(
          new Request("https://api.peal.example/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signedRequest }),
            headers: { "content-type": "application/json" },
            method: "POST",
          }),
        );
        expect(delRes.status).toBe(503);
        const delText = await delRes.text();
        expect(delText).not.toContain("confirmation_code");
      }

      // Deauthorize callback also returns 503 when deletion fails
      failMode = "delete_token";
      const deauthFail = await handler(
        new Request("https://api.peal.example/api/data-deletion/facebook/deauthorize", {
          body: JSON.stringify({ signed_request: signedRequest }),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(deauthFail.status).toBe(503);

      // Once storage recovers, Meta retry succeeds with 200 + confirmation_code and deletes the token
      failMode = "none";
      const retryOk = await handler(
        new Request("https://api.peal.example/api/data-deletion/facebook", {
          body: JSON.stringify({ signed_request: signedRequest }),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(retryOk.status).toBe(200);
      expect(await retryOk.text()).toContain("confirmation_code");
      expect(
        await Effect.runPromise(baseOpStore.getEncryptedToken("soc_fb_meta_fail_1")),
      ).toBeNull();
    } finally {
      await dispose();
    }
  });
});
