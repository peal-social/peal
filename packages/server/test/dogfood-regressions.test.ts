import { describe, expect, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { makeLinkedInAdapter } from "../src/adapters/social/LinkedInAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { resolveAdAccountProfiles } from "../src/http/oauth/profiles.ts";
import { normalizeHttpRoute, PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageLive } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const makeTestServer = () =>
  Effect.gen(function* () {
    const configLayer = ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      s3AccessKeyId: Option.some(Redacted.make("AKIA_TEST_ACCESS_KEY")),
      s3Bucket: "peal-prod-media",
      s3Endpoint: Option.some("https://account123.eu.r2.cloudflarestorage.com"),
      s3PublicBaseUrl: Option.none(),
      s3Region: "auto",
      s3SecretAccessKey: Option.some(Redacted.make("SECRET_TEST_KEY_0123456789abcdef")),
      strictDomainSync: true,
    });

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const executor = makeAdExecutorMemory();
    const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));

    const baseInfra = Layer.mergeAll(
      configLayer,
      fakeHttp,
      OperationalStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageLive.pipe(Layer.provide(configLayer)),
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
    const appLayer = Layer.mergeAll(
      fullInfra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const sharedCtx = yield* Layer.build(appLayer);
    const sharedLayer = Layer.succeedContext(sharedCtx);
    const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const store = yield* OperationalStore.pipe(Effect.provide(sharedLayer));
    const auth = yield* AuthService.pipe(Effect.provide(sharedLayer));
    const betterAuth = yield* PealBetterAuth.pipe(Effect.provide(sharedLayer));

    return { auth, betterAuth, handler, store };
  });

const PresignResSchema = Schema.Struct({
  mediaAssetId: Schema.String,
  objectKey: Schema.String,
  publicUrl: Schema.String,
  uploadUrl: Schema.String,
});

const MediaListResSchema = Schema.Struct({
  mediaAssets: Schema.Array(
    Schema.Struct({
      byteSize: Schema.Finite,
      contentType: Schema.String,
      fileName: Schema.String,
      id: Schema.String,
      objectKey: Schema.String,
      publicUrl: Schema.String,
    }),
  ),
});

const SessionResSchema = Schema.Struct({
  authenticated: Schema.Boolean,
  currentSessionId: Schema.optional(Schema.NullOr(Schema.String)),
  currentSessionToken: Schema.optional(Schema.NullOr(Schema.String)),
  linkedProviders: Schema.optional(Schema.Array(Schema.String)),
});

describe("Production dogfooding regressions", () => {
  it.effect(
    "routes private S3/R2 browser previews through authenticated /api/media/view redirect, lists workspace media, and removes deleted assets via DomainSync",
    () =>
      Effect.gen(function* () {
        const server = yield* makeTestServer();
        const wsId = "ws_media_priv";
        const otherWsId = "ws_media_other";
        const ownerKey = "peal_sk_owner_media_test_key";
        const otherKey = "peal_sk_other_media_test_key";

        yield* server.auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_owner_media"),
          revoked: false,
          role: "owner",
          scopes: ["workspace:read", "workspace:write"],
          secret: ownerKey,
          userId: UserId.make("user_owner_media"),
          workspaceId: WorkspaceId.make(wsId),
        });
        yield* server.auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_other_media"),
          revoked: false,
          role: "owner",
          scopes: ["workspace:read", "workspace:write"],
          secret: otherKey,
          userId: UserId.make("user_other_media"),
          workspaceId: WorkspaceId.make(otherWsId),
        });

        const presignRes = yield* Effect.promise(() =>
          server.handler(
            new Request("https://api.peal.example/api/media/presign", {
              body: JSON.stringify({
                byteSize: 128,
                filename: "hero.png",
                mimeType: "image/png",
                workspaceId: wsId,
              }),
              headers: {
                authorization: `Bearer ${ownerKey}`,
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(presignRes.status).toBe(200);
        const presignJson = yield* Effect.promise(() => presignRes.json());
        const presigned = Schema.decodeUnknownSync(PresignResSchema)(presignJson);

        const mediaId = presigned.mediaAssetId;
        expect(presigned.publicUrl).toBe(
          `https://api.peal.example/api/media/view/${wsId}/${mediaId}`,
        );
        expect(presigned.uploadUrl).toContain("X-Amz-Signature=");

        // Unauthenticated and cross-tenant preview requests fail closed.
        const unauthView = yield* Effect.promise(() =>
          server.handler(new Request(presigned.publicUrl, { method: "GET" })),
        );
        expect(unauthView.status).toBe(401);

        const crossTenantView = yield* Effect.promise(() =>
          server.handler(
            new Request(presigned.publicUrl, {
              headers: { authorization: `Bearer ${otherKey}` },
              method: "GET",
            }),
          ),
        );
        expect(crossTenantView.status).toBe(403);

        // Authorized workspace member receives a 302 redirect to a SigV4 presigned GET URL.
        const okView = yield* Effect.promise(() =>
          server.handler(
            new Request(presigned.publicUrl, {
              headers: { authorization: `Bearer ${ownerKey}` },
              method: "GET",
            }),
          ),
        );
        expect(okView.status).toBe(302);
        const location = okView.headers.get("location") ?? "";
        expect(location).toContain("account123.eu.r2.cloudflarestorage.com/peal-prod-media/");
        expect(location).toContain("X-Amz-Signature=");
        expect(okView.headers.get("cache-control")).toBe("private, max-age=600");

        // Legacy unsigned private R2 URLs in peal_media_assets are normalized on list.
        yield* server.store.saveMediaAsset({
          byteSize: 256,
          contentType: "image/jpeg",
          createdAtIso: "2026-12-20T00:00:00.000Z",
          fileName: "legacy.jpg",
          mediaAssetId: "med_legacy_02",
          objectKey: `workspaces/${wsId}/media/med_legacy_02/legacy.jpg`,
          publicUrl: `https://account123.eu.r2.cloudflarestorage.com/peal-prod-media/workspaces/${wsId}/media/med_legacy_02/legacy.jpg`,
          workspaceId: wsId,
        });

        const listRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`https://api.peal.example/api/media/${wsId}`, {
              headers: { authorization: `Bearer ${ownerKey}` },
              method: "GET",
            }),
          ),
        );
        expect(listRes.status).toBe(200);
        const listJson = yield* Effect.promise(() => listRes.json());
        const listed = Schema.decodeUnknownSync(MediaListResSchema)(listJson);
        expect(listed.mediaAssets.map((asset) => asset.id)).toContain(mediaId);
        expect(listed.mediaAssets.find((asset) => asset.id === "med_legacy_02")?.publicUrl).toBe(
          `https://api.peal.example/api/media/view/${wsId}/med_legacy_02`,
        );

        // Reserve + Delete via /v1/DeleteMediaAsset removes the row from OperationalStore via DomainSync.
        const reserveRes = yield* Effect.promise(() =>
          server.handler(
            new Request("https://api.peal.example/v1/ReserveMediaUpload", {
              body: JSON.stringify({
                commandId: "cmd_res_01",
                consistency: "strong",
                input: {
                  byteSize: 128,
                  contentType: "image/png",
                  fileName: "hero.png",
                  mediaId,
                  storageKey: presigned.objectKey,
                  workspaceId: wsId,
                },
              }),
              headers: {
                authorization: `Bearer ${ownerKey}`,
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(reserveRes.status).toBe(200);

        const deleteRes = yield* Effect.promise(() =>
          server.handler(
            new Request("https://api.peal.example/v1/DeleteMediaAsset", {
              body: JSON.stringify({
                commandId: "cmd_del_01",
                consistency: "strong",
                input: {
                  mediaId,
                  workspaceId: wsId,
                },
              }),
              headers: {
                authorization: `Bearer ${ownerKey}`,
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(deleteRes.status).toBe(200);

        const listAfterDelete = yield* Effect.promise(() =>
          server.handler(
            new Request(`https://api.peal.example/api/media/${wsId}`, {
              headers: { authorization: `Bearer ${ownerKey}` },
              method: "GET",
            }),
          ),
        );
        const afterJson = yield* Effect.promise(() => listAfterDelete.json());
        const after = Schema.decodeUnknownSync(MediaListResSchema)(afterJson);
        expect(after.mediaAssets.map((asset) => asset.id)).not.toContain(mediaId);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "returns currentSessionId, currentSessionToken, and linked OAuth providers from /api/session",
    () =>
      Effect.gen(function* () {
        const server = yield* makeTestServer();
        const signUpRes = yield* Effect.promise(() =>
          server.handler(
            new Request("https://api.peal.example/api/auth/sign-up/email", {
              body: JSON.stringify({
                email: "linked-owner@peal.example",
                name: "Linked Owner",
                password: "StrongPassword123!",
              }),
              headers: {
                "content-type": "application/json",
                origin: "https://app.peal.example",
              },
              method: "POST",
            }),
          ),
        );
        expect(signUpRes.status).toBe(200);
        const rawCookie = signUpRes.headers.get("set-cookie") ?? "";
        const cookiePair = rawCookie.split(";")[0] ?? "";
        expect(cookiePair.length).toBeGreaterThan(0);

        // Link a Google OAuth account record for this user in Better Auth's adapter.
        const SignUpBodySchema = Schema.Struct({
          user: Schema.Struct({ id: Schema.String }),
        });
        const signUpJson = yield* Effect.promise(() => signUpRes.json());
        const signUpBody = Schema.decodeUnknownSync(SignUpBodySchema)(signUpJson);
        const userId = signUpBody.user.id;
        expect(userId.length).toBeGreaterThan(0);

        yield* Effect.promise(async () => {
          const context = await server.betterAuth.auth.$context;
          await context.adapter.create({
            data: {
              accountId: "google-sub-123",
              createdAt: new Date(),
              providerId: "google",
              updatedAt: new Date(),
              userId,
            },
            model: "account",
          });
        });

        const sessionRes = yield* Effect.promise(() =>
          server.handler(
            new Request("https://api.peal.example/api/session", {
              headers: { cookie: cookiePair },
              method: "GET",
            }),
          ),
        );
        expect(sessionRes.status).toBe(200);
        const sessionJson = yield* Effect.promise(() => sessionRes.json());
        const session = Schema.decodeUnknownSync(SessionResSchema)(sessionJson);

        expect(session.authenticated).toBe(true);
        expect(session.currentSessionId).toBeTruthy();
        expect(session.currentSessionToken).toBeTruthy();
        expect(session.linkedProviders).toEqual(["google"]);
      }).pipe(Effect.scoped),
  );

  it("normalizes /api/media/view and /api/media workspace paths into low-cardinality metric templates", () => {
    expect(normalizeHttpRoute("/api/media/view/ws_123/med_456")).toBe(
      "/api/media/view/:workspaceId/:assetId",
    );
    expect(normalizeHttpRoute("/api/media/ws_123")).toBe("/api/media/:workspaceId");
  });

  it.effect(
    "skips LinkedIn fetchNativePosts for personal urn:li:person profiles without making upstream requests",
    () =>
      Effect.gen(function* () {
        let requestsMade = 0;
        const client = HttpClient.make((request) => {
          requestsMade += 1;
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("Forbidden", { status: 403 })),
          );
        });

        const posts = yield* makeLinkedInAdapter(client).fetchNativePosts(
          {
            accessToken: Redacted.make("li-personal-token"),
            externalAccountId: "urn:li:person:abc123",
            handle: "personal-member",
          },
          20,
        );

        expect(posts).toEqual([]);
        expect(requestsMade).toBe(0);
      }),
  );

  it.effect(
    "includes Meta Graph API error code and message details when ad account profile lookup returns 400",
    () =>
      Effect.gen(function* () {
        const fakePublicHttp = yield* PublicHttp.pipe(
          Effect.provide(
            PublicHttpFake(() => ({
              body: JSON.stringify({
                error: {
                  code: 190,
                  error_subcode: 463,
                  message: "Error validating access token: Session has expired",
                  type: "OAuthException",
                },
              }),
              headers: { "content-type": "application/json" },
              status: 400,
            })),
          ),
        );

        const outcome = yield* resolveAdAccountProfiles(
          fakePublicHttp,
          "meta",
          "expired-token",
          Option.none(),
        ).pipe(Effect.flip);

        expect(outcome.code).toBe("profile_lookup_failed");
        expect(outcome.reason).toContain("HTTP 400");
        expect(outcome.reason).toContain("code=190");
        expect(outcome.reason).toContain("subcode=463");
        expect(outcome.reason).toContain("OAuthException");
        expect(outcome.reason).toContain("Session has expired");
      }),
  );
});
