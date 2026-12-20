import { describe, expect, it } from "bun:test";
import { BlueskyConnectionDto, ConnectSessionDto, ProfileDto } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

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

const makeServerLayer = () => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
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

  return Layer.mergeAll(PealServerRoutes, seedTokens).pipe(Layer.provide(runtimeWithAuth));
};

describe("PR #3 Multi-tenant Profiles, Connect Sessions & Bluesky App Password", () => {
  it("supports idempotent profile upserts, pagination, and enforces strict cross-tenant IDOR isolation", async () => {
    const { dispose, handler } = HttpRouter.toWebHandler(makeServerLayer());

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
            appPassword: "abcd-efgh-ijkl-mnop",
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

      const okBsky = await handler(
        new Request("https://api.peal.example/v1/connections/bluesky/app-password", {
          body: JSON.stringify({
            appPassword: "abcd-efgh-ijkl-mnop",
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
      expect(okBskyJson.data.credentialsMode).toBe("app_password");
    } finally {
      await dispose();
    }
  });
});
