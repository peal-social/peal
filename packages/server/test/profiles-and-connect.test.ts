import { describe, expect, it } from "bun:test";
import { BlueskyConnectionDto, ConnectSessionDto, PealApi, ProfileDto } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { blueskyIdentityReply } from "./connection-harness.ts";
import { readUntil } from "./support/domain-rows.ts";

const utf8Decoder = new TextDecoder();

const decodeBody = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";

const wsA = WorkspaceId.make("ws_tenant_a");
const wsB = WorkspaceId.make("ws_tenant_b");
const userA = UserId.make("usr_tenant_a");
const userB = UserId.make("usr_tenant_b");

const UpsertProfileResponseSchema = Schema.Struct({
  created: Schema.Boolean,
  data: ProfileDto,
});

const ProfileReadResponseSchema = Schema.Struct({
  data: ProfileDto,
  receipt: Schema.optionalKey(Schema.Json),
});

const ConnectSessionResponseSchema = Schema.Struct({
  data: ConnectSessionDto,
});

const BlueskyConnectionResponseSchema = Schema.Struct({
  data: BlueskyConnectionDto,
});

const BlueskyCreateSessionBodySchema = Schema.fromJsonString(
  Schema.Struct({
    identifier: Schema.optional(Schema.String),
    password: Schema.optional(Schema.String),
  }),
);

const makeServerLayer = () => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const fakeHttp = PublicHttpFake((outboundReq) => {
    if (outboundReq.url === "https://bsky.social/xrpc/com.atproto.server.createSession") {
      const parsed = Schema.decodeSync(BlueskyCreateSessionBodySchema)(decodeBody(outboundReq));
      if (parsed.password !== "valid-app-pass-synthetic") {
        return { body: JSON.stringify({ error: "AuthenticationRequired" }), status: 401 };
      }
      return {
        body: JSON.stringify({
          accessJwt: "bsky_access_jwt_synthetic_1",
          did: "did:plc:alicesynthetic1",
          handle: "alice.bsky.social",
          refreshJwt: "bsky_refresh_jwt_synthetic_1",
        }),
        status: 200,
      };
    }

    return (
      blueskyIdentityReply(outboundReq, [
        {
          did: "did:plc:alicesynthetic1",
          handle: "alice.bsky.social",
          pds: "https://amanita.us-east.host.bsky.network",
        },
      ]) ?? { body: "{}", status: 404 }
    );
  });

  const baseInfra = Layer.mergeAll(
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    fakeHttp,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
  );

  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
    TokenVaultLive.pipe(Layer.provide(baseInfra)),
  );

  const infra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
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

  const seedTokens = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_tenant_a"),
        revoked: false,
        role: "owner",
        scopes: ["workspace:read", "workspace:write", "workspace:publish"],
        secret: "sk_tenant_a",
        userId: userA,
        workspaceId: wsA,
      });
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_tenant_b"),
        revoked: false,
        role: "owner",
        scopes: ["workspace:read", "workspace:write", "workspace:publish"],
        secret: "sk_tenant_b",
        userId: userB,
        workspaceId: wsB,
      });
    }),
  ).pipe(Layer.provide(runtimeWithAuth));

  const appLayer = Layer.mergeAll(runtimeWithAuth, seedTokens);
  return { appLayer };
};

describe("PR #3 Multi-tenant Profiles, Connect Sessions & Bluesky App Password", () => {
  it("supports idempotent profile upserts, pagination, and enforces strict cross-tenant IDOR isolation", async () => {
    const { appLayer } = makeServerLayer();
    const scope = await Effect.runPromise(Scope.make());
    const sharedCtx = await Effect.runPromise(
      Layer.build(appLayer).pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const { dispose, handler } = HttpRouter.toWebHandler(
      PealFullServerRoutes.pipe(Layer.provide(Layer.succeedContext(sharedCtx))),
    );

    try {
      const unauth = await handler(new Request("https://api.peal.example/v1/profiles"));
      expect(unauth.status).toBe(401);

      const put1 = await handler(
        new Request("https://api.peal.example/v1/profiles/by-external/cust_acme_42", {
          body: JSON.stringify({
            displayName: "Northstar Coffee",
            timeZone: "America/New_York",
          }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "PUT",
        }),
      );
      expect(put1.status).toBe(200);
      const body1 = Schema.decodeUnknownSync(UpsertProfileResponseSchema)(await put1.json());
      expect(body1.created).toBe(true);
      expect(body1.data.externalId).toBe("cust_acme_42");
      const profileId = body1.data.id;

      const put2 = await handler(
        new Request("https://api.peal.example/v1/profiles/by-external/cust_acme_42", {
          body: JSON.stringify({ displayName: "Northstar Roasters" }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "PUT",
        }),
      );
      expect(put2.status).toBe(200);
      const body2 = Schema.decodeUnknownSync(UpsertProfileResponseSchema)(await put2.json());
      expect(body2.created).toBe(false);
      expect(body2.data.id).toBe(profileId);
      expect(body2.data.displayName).toBe("Northstar Roasters");

      const idor = await handler(
        new Request(`https://api.peal.example/v1/profiles/${profileId}`, {
          headers: { authorization: "Bearer sk_tenant_b" },
        }),
      );
      expect(idor.status).toBe(404);

      const ownGet = await handler(
        new Request(`https://api.peal.example/v1/profiles/${profileId}`, {
          headers: { authorization: "Bearer sk_tenant_a" },
        }),
      );
      expect(ownGet.status).toBe(200);
      const ownJson = Schema.decodeUnknownSync(ProfileReadResponseSchema)(await ownGet.json());
      expect(ownJson.receipt).toBeUndefined();

      const badRedirect = await handler(
        new Request("https://api.peal.example/v1/connect-sessions", {
          body: JSON.stringify({
            platform: "instagram",
            profileId,
            redirectUrl: "javascript:alert(1)",
          }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(badRedirect.status).toBe(400);

      const minted = await handler(
        new Request("https://api.peal.example/v1/connect-sessions", {
          body: JSON.stringify({
            headless: true,
            platform: "instagram",
            profileId,
            redirectUrl: "https://customer.example/callback",
            scopes: ["instagram_business_basic", "instagram_business_content_publish"],
          }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(minted.status).toBe(200);
      const mintedJson = Schema.decodeUnknownSync(ConnectSessionResponseSchema)(
        await minted.json(),
      );
      expect(mintedJson.data.status).toBe("pending");
      expect(mintedJson.data.connectUrl).toContain(`/connect/${mintedJson.data.id}`);

      // Public visitor read resolves the minted connect session token (200, not 404)
      const publicLookup = await handler(
        new Request(`https://api.peal.example/api/public/connect/${mintedJson.data.id}`),
      );
      expect(publicLookup.status).toBe(200);

      // Finalizing before any Instagram account is connected fails with 409 CONFLICT
      const prematureFinalize = await handler(
        new Request(`https://api.peal.example/v1/connect-sessions/${mintedJson.data.id}/finalize`, {
          body: JSON.stringify({ selectedAccountIds: ["ig_biz_1"] }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(prematureFinalize.status).toBe(409);

      // Once a real Instagram account is connected in the workspace, finalize succeeds
      await Effect.runPromise(
        Effect.gen(function* () {
          const vault = yield* TokenVault;
          yield* vault.storeSocialCredential({
            accountRefId: "soc_instagram_connected_1",
            credentials: {
              accessToken: Redacted.make("ig_tok_synthetic_1"),
              externalAccountId: "ig_biz_1",
              handle: "@northstar",
            },
            expiresAtMs: null,
            platform: "instagram",
            refreshToken: null,
            scopes: "instagram_basic",
            workspaceId: wsA,
            xAnalyticsOptIn: false,
          });
        }).pipe(Effect.provide(Layer.succeedContext(sharedCtx))),
      );

      const finalized = await handler(
        new Request(`https://api.peal.example/v1/connect-sessions/${mintedJson.data.id}/finalize`, {
          body: JSON.stringify({ selectedAccountIds: ["ig_biz_1"] }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(finalized.status).toBe(200);
      const finalizedJson = Schema.decodeUnknownSync(ConnectSessionResponseSchema)(
        await finalized.json(),
      );
      expect(finalizedJson.data.status).toBe("completed");
      expect(finalizedJson.data.selectedAccountIds).toEqual(["ig_biz_1"]);

      const ssrfBsky = await handler(
        new Request("https://api.peal.example/v1/connections/bluesky/app-password", {
          body: JSON.stringify({
            appPassword: "valid-app-pass-synthetic",
            identifier: "alice.bsky.social",
            profileId,
            serviceUrl: "http://127.0.0.1:8080",
          }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(ssrfBsky.status).toBe(400);

      const badPasswordBsky = await handler(
        new Request("https://api.peal.example/v1/connections/bluesky/app-password", {
          body: JSON.stringify({
            appPassword: "wrong-app-password-synthetic",
            identifier: "@alice.bsky.social",
            profileId,
          }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(badPasswordBsky.status).toBe(401);

      const okBsky = await handler(
        new Request("https://api.peal.example/v1/connections/bluesky/app-password", {
          body: JSON.stringify({
            appPassword: "valid-app-pass-synthetic",
            identifier: "@alice.bsky.social",
            profileId,
          }),
          headers: {
            authorization: "Bearer sk_tenant_a",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(okBsky.status).toBe(200);
      const okBskyJson = Schema.decodeUnknownSync(BlueskyConnectionResponseSchema)(
        await okBsky.json(),
      );
      expect(okBskyJson.data.handle).toBe("alice.bsky.social");
      expect(okBskyJson.data.externalAccountId).toBe("did:plc:alicesynthetic1");
      expect(okBskyJson.data.credentialsMode).toBe("app_password");

      // Verify JWT (not raw app password) was stored in vault and account registered in domain
      await Effect.runPromise(
        Effect.gen(function* () {
          const vault = yield* TokenVault;
          const peal = yield* PealApi.Client;
          const stored = yield* vault.getSocialCredential(okBskyJson.data.id, {
            platform: "bluesky",
            workspaceId: wsA,
          });
          expect(Redacted.value(stored.credentials.accessToken)).toBe(
            "bsky_access_jwt_synthetic_1",
          );
          expect(Redacted.value(stored.credentials.accessToken)).not.toBe(
            "valid-app-pass-synthetic",
          );
          expect(stored.refreshToken !== null ? Redacted.value(stored.refreshToken) : null).toBe(
            "bsky_refresh_jwt_synthetic_1",
          );
          // The list of accounts follows the connection, so it may take a moment to show it.
          const connections = yield* readUntil(
            peal.WorkspaceConnections.get(wsA, {
              headers: Headers.fromInput({ authorization: "Bearer sk_tenant_a" }),
            }),
            (view) => view?.connections[okBskyJson.data.id] !== undefined,
          );
          expect(connections?.connections[okBskyJson.data.id]?.platform).toBe("bluesky");
          expect(connections?.connections[okBskyJson.data.id]?.status).toBe("active");
        }).pipe(Effect.provide(Layer.succeedContext(sharedCtx))),
      );
    } finally {
      await dispose();
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  });
});
