import { describe, expect, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { resolvePostHogApiHost, ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { resolveSafeAppRedirectUrl } from "../src/http/HttpHelpers.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake, validateOutboundUrl } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { stripTrailingSlashes } from "../src/shared/ServerHelpers.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

describe("Security, SSRF, RBAC, IDOR, and Input Validation Hardening", () => {
  it.effect(
    "blocks trailing-dot hostnames, IPv6 mapped/NAT64/6to4/SIIT/multicast variants, RFC2544/TEST-NET, and malformed redirects in PublicHttp",
    () =>
      Effect.gen(function* () {
        const blockedUrls = [
          "https://localhost./admin",
          "https://metadata.google.internal./computeMetadata/v1/",
          "https://sub.localhost./secret",
          "https://127.0.0.1./internal",
          "https://[0:0:0:0:0:ffff:7f00:1]/",
          "https://[::ffff:127.0.0.1]/",
          "https://[::ffff:0:127.0.0.1]/",
          "https://[64:ff9b::169.254.169.254]/latest/meta-data/",
          "https://[2002:7f00:0001::1]/",
          "https://[0:0::1]/",
          "https://[ff02::1]/",
          "https://[fc00::1]/",
          "https://[fe80::1]/",
          "https://198.18.0.1/",
          "https://192.0.2.1/",
          "https://100.64.0.1/",
          "https://2130706433/",
          "https://0x7f000001/",
          "https://user:pass@api.linkedin.com/v2/posts",
          "http://api.linkedin.com/v2/posts",
        ];

        for (const candidate of blockedUrls) {
          const exit = yield* validateOutboundUrl(candidate).pipe(Effect.exit);
          expect(Exit.isFailure(exit)).toBe(true);
        }

        const allowed = yield* validateOutboundUrl("https://api.linkedin.com/v2/posts");
        expect(allowed.hostname).toBe("api.linkedin.com");

        // Malformed redirect Location must fail cleanly (never throw uncaught defect)
        const redirectLayer = PublicHttpFake(() => ({
          body: "",
          headers: { location: "http://[invalid-redirect-host" },
          status: 302,
        }));

        const redirectExit = yield* Effect.gen(function* () {
          const http = yield* PublicHttp;

          return yield* http.execute(HttpClientRequest.get("https://hooks.example.com/test"));
        }).pipe(Effect.provide(redirectLayer), Effect.exit);

        expect(Exit.isFailure(redirectExit)).toBe(true);

        // Redirect pointing to private loopback must also fail SSRF check
        const privateRedirectLayer = PublicHttpFake(() => ({
          body: "",
          headers: { location: "http://127.0.0.1:4000/healthz" },
          status: 302,
        }));

        const privateRedirectExit = yield* Effect.gen(function* () {
          const http = yield* PublicHttp;

          return yield* http.execute(HttpClientRequest.get("https://hooks.example.com/test"));
        }).pipe(Effect.provide(privateRedirectLayer), Effect.exit);

        expect(Exit.isFailure(privateRedirectExit)).toBe(true);
      }),
  );

  it.effect(
    "enforces cross-workspace IDOR isolation, owner-only RBAC, OAuth redirect/scope allowlists, SAML SSRF checks, and signed media uploads",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsA = WorkspaceId.make("ws_sec_alpha");
          const wsB = WorkspaceId.make("ws_sec_beta");
          const ownerA = UserId.make("usr_sec_owner_a");
          const editorA = UserId.make("usr_sec_editor_a");
          const agentA = UserId.make("usr_sec_agent_a");
          const ownerB = UserId.make("usr_sec_owner_b");

          const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
          const config = ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: true,
            posthogPublicKey: Option.some("phc_test_key"),
            s3AccessKeyId: Option.none(),
            s3SecretAccessKey: Option.none(),
          });

          const runtime = makePealRuntimeInMemory();
          const payments = makePaymentProviderMemory();
          const executor = makeAdExecutorMemory();

          const baseInfra = Layer.mergeAll(
            config,
            fakeHttp,
            OperationalStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          );

          const authAndVault = Layer.mergeAll(
            PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
            TokenVaultLive.pipe(Layer.provide(baseInfra)),
          );

          const fullInfra = Layer.mergeAll(
            baseInfra,
            authAndVault,
            AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
          );

          const externals = Layer.mergeAll(
            SessionLive,
            ErasureCascadeLive,
            ReconnectAlertsLive,
            payments.layer,
            PublishDispatcherLive,
            executor.layer,
          ).pipe(Layer.provide(fullInfra));

          const appLayer = runtime.layer.pipe(
            Layer.provideMerge(externals),
            Layer.provideMerge(fullInfra),
          );

          const sharedContext = yield* Layer.build(appLayer);
          const sharedLayer = Layer.succeedContext(sharedContext);
          const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
          const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });

          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;

            yield* store.upsertMembership({
              email: "owner-a@alpha.example",
              mfaEnabled: true,
              name: "Owner A",
              role: "owner",
              userId: ownerA,
              workspaceId: wsA,
            });
            yield* store.upsertMembership({
              email: "editor-a@alpha.example",
              mfaEnabled: false,
              name: "Editor A",
              role: "editor",
              userId: editorA,
              workspaceId: wsA,
            });
            yield* store.upsertMembership({
              email: "owner-b@beta.example",
              mfaEnabled: true,
              name: "Owner B",
              role: "owner",
              userId: ownerB,
              workspaceId: wsB,
            });

            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "sec_owner_a",
              userId: ownerA,
              workspaceId: wsA,
            });
            yield* auth.registerSession({
              role: "editor",
              secondFactor: false,
              token: "sec_editor_a",
              userId: editorA,
              workspaceId: wsA,
            });
            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_sec_agent_a"),
              revoked: false,
              role: "owner",
              scopes: ["workspace:read", "workspace:write", "ads:propose"],
              secret: "peal_sk_sec_agent_a",
              userId: agentA,
              workspaceId: wsA,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "sec_owner_b",
              userId: UserId.make("usr_sec_owner_b"),
              workspaceId: wsB,
            });
          }).pipe(Effect.provide(sharedLayer));

          const request = (path: string, init: RequestInit) =>
            Effect.promise(() => handler(new Request(`https://api.peal.example${path}`, init)));

          // 1. Cross-workspace IDOR blocked (Owner A -> Workspace B)
          const idorStateRes = yield* request(`/api/enterprise/${wsB}/state`, {
            headers: { authorization: "Bearer sec_owner_a" },
            method: "GET",
          });
          expect(idorStateRes.status).toBe(403);

          const idorSamlRes = yield* request(`/api/enterprise/${wsB}/saml`, {
            body: '{"domain":"beta.example","enabled":true,"metadataUrl":"https://idp.beta.example/meta"}',
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "PUT",
          });
          expect(idorSamlRes.status).toBe(403);

          const idorPresignRes = yield* request("/api/media/presign", {
            body: `{"byteSize":1024,"filename":"a.png","mimeType":"image/png","workspaceId":"${wsB}"}`,
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(idorPresignRes.status).toBe(403);

          // 2. Non-owner editor & API key blocked from Enterprise owner mutations
          for (const token of ["sec_editor_a", "peal_sk_sec_agent_a"]) {
            const toggleRes = yield* request(`/api/enterprise/${wsA}/scim/toggle`, {
              body: '{"enabled":true}',
              headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
              method: "POST",
            });
            expect(toggleRes.status).toBe(403);

            const oauthRes = yield* request(`/api/enterprise/${wsA}/oauth-apps`, {
              body: '{"name":"Rogue App","redirectUri":"https://app.example.com/cb","scopes":["workspace:read"]}',
              headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
              method: "POST",
            });
            expect(oauthRes.status).toBe(403);
          }

          // 3. Internal system token spoofing rejected with 401
          const spoofRes = yield* request(`/api/enterprise/${wsA}/state`, {
            headers: {
              "x-peal-internal-system-name": "fake-worker",
              "x-peal-internal-system-token": "peal_sys_guessed_000000000000",
            },
            method: "GET",
          });
          expect(spoofRes.status).toBe(401);

          // 4. OAuth redirect URI host-spoof & scope escalation attacks rejected with 400
          const badRedirectUris = [
            "http://localhost.evil.com/steal",
            "http://127.0.0.1.evil.com/steal",
            "http://localhost@evil.com/steal",
            "https://app.example.com/cb#fragment",
            "javascript:alert(1)",
            "http://example.com/insecure",
          ];

          const encodeOAuthBody = Schema.encodeSync(
            Schema.fromJsonString(
              Schema.Struct({
                name: Schema.String,
                redirectUri: Schema.String,
                scopes: Schema.Array(Schema.String),
              }),
            ),
          );

          for (const badUri of badRedirectUris) {
            const response = yield* request(`/api/enterprise/${wsA}/oauth-apps`, {
              body: encodeOAuthBody({
                name: "Bad Redirect App",
                redirectUri: badUri,
                scopes: ["workspace:read"],
              }),
              headers: {
                authorization: "Bearer sec_owner_a",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(response.status).toBe(400);
          }

          const badScopeRes = yield* request(`/api/enterprise/${wsA}/oauth-apps`, {
            body: '{"name":"Escalated App","redirectUri":"https://app.example.com/cb","scopes":["ads:approve"]}',
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(badScopeRes.status).toBe(400);

          const goodLocalOAuthRes = yield* request(`/api/enterprise/${wsA}/oauth-apps`, {
            body: '{"name":"Local CLI","redirectUri":"http://localhost:8787/callback","scopes":["workspace:read","ads:propose"]}',
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(goodLocalOAuthRes.status).toBe(201);

          // 5. SAML metadataUrl SSRF and invalid domain rejected with 400
          const badSamlUrlRes = yield* request(`/api/enterprise/${wsA}/saml`, {
            body: '{"domain":"alpha.example","enabled":true,"metadataUrl":"http://169.254.169.254/latest/meta-data/"}',
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "PUT",
          });
          expect(badSamlUrlRes.status).toBe(400);

          const badSamlDomainRes = yield* request(`/api/enterprise/${wsA}/saml`, {
            body: '{"domain":"not a domain!!","enabled":true,"metadataUrl":"https://idp.alpha.example/meta"}',
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "PUT",
          });
          expect(badSamlDomainRes.status).toBe(400);

          // 6. Media presign rejects invalid sizes & disallowed MIME types (never swallowed by local fallback)
          const zeroSizeRes = yield* request("/api/media/presign", {
            body: `{"byteSize":0,"filename":"empty.png","mimeType":"image/png","workspaceId":"${wsA}"}`,
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(zeroSizeRes.status).toBe(400);

          const hugeSizeRes = yield* request("/api/media/presign", {
            body: `{"byteSize":9999999999,"filename":"huge.png","mimeType":"image/png","workspaceId":"${wsA}"}`,
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(hugeSizeRes.status).toBe(400);

          const svgRes = yield* request("/api/media/presign", {
            body: `{"byteSize":256,"filename":"xss.svg","mimeType":"image/svg+xml","workspaceId":"${wsA}"}`,
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(svgRes.status).toBe(400);

          // 7. PostHog relay blocks non-GET/POST methods
          const badMethodRelay = yield* request("/pulse/site/e/capture", { method: "DELETE" });
          expect(badMethodRelay.status).toBe(405);

          // 8. Persisted Workspace API Keys: scope allowlist, auth + duplicate Bearer resilience, cross-tenant revoke isolation, immediate revocation (BUG-041 & BUG-042)
          const badKeyScope = yield* request(`/api/enterprise/${wsA}/api-keys`, {
            body: '{"name":"Escalated Key","scopes":["ads:approve"]}',
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(badKeyScope.status).toBe(400);

          const createdKeyRes = yield* request(`/api/enterprise/${wsA}/api-keys`, {
            body: '{"name":"CI Automation Key","scopes":["workspace:read","workspace:write"]}',
            headers: {
              authorization: "Bearer sec_owner_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(createdKeyRes.status).toBe(201);
          const createdKeyBody = yield* Effect.promise(() => createdKeyRes.json());
          const createdKey = Schema.decodeUnknownSync(
            Schema.Struct({
              apiKey: Schema.Struct({ id: Schema.String, name: Schema.String }),
              secret: Schema.String,
            }),
          )(createdKeyBody);
          expect(createdKey.secret.startsWith("peal_sk_")).toBe(true);

          const keyAuthedRes = yield* request(`/api/enterprise/${wsA}/state`, {
            headers: { authorization: `Bearer ${createdKey.secret}` },
          });
          expect(keyAuthedRes.status).toBe(200);

          const dupBearerRes = yield* request(`/api/enterprise/${wsA}/state`, {
            headers: { authorization: `Bearer ${createdKey.secret}, Bearer ${createdKey.secret}` },
          });
          expect(dupBearerRes.status).toBe(200);

          const mismatchedBearerRes = yield* request(`/api/enterprise/${wsA}/state`, {
            headers: { authorization: `Bearer ${createdKey.secret}, Bearer peal_sk_other` },
          });
          expect(mismatchedBearerRes.status).toBe(401);

          const crossTenantRevoke = yield* request(
            `/api/enterprise/${wsB}/api-keys/${createdKey.apiKey.id}`,
            {
              headers: { authorization: "Bearer sec_owner_b" },
              method: "DELETE",
            },
          );
          expect(crossTenantRevoke.status).toBe(404);

          const ownerRevoke = yield* request(
            `/api/enterprise/${wsA}/api-keys/${createdKey.apiKey.id}`,
            {
              headers: { authorization: "Bearer sec_owner_a" },
              method: "DELETE",
            },
          );
          expect(ownerRevoke.status).toBe(200);

          const revokedRes = yield* request(`/api/enterprise/${wsA}/state`, {
            headers: { authorization: `Bearer ${createdKey.secret}` },
          });
          expect(revokedRes.status).toBe(401);

          // Universal HTTP security headers on 200, 401, 404, and CORS OPTIONS preflight responses
          const healthRes = yield* request("/healthz", { method: "GET" });
          const notFoundRes = yield* request("/__nonexistent_security_probe__", { method: "GET" });
          const preflightRes = yield* request("/healthz", {
            headers: {
              "access-control-request-method": "GET",
              origin: "https://app.peal.example",
            },
            method: "OPTIONS",
          });

          expect(healthRes.status).toBe(200);
          expect(notFoundRes.status).toBe(404);
          expect(preflightRes.status).toBe(204);
          expect(preflightRes.headers.get("access-control-allow-origin")).toBe(
            "https://app.peal.example",
          );

          for (const response of [healthRes, revokedRes, notFoundRes, preflightRes]) {
            expect(response.headers.get("x-content-type-options")).toBe("nosniff");
            expect(response.headers.get("x-frame-options")).toBe("DENY");
            expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
            expect(response.headers.get("permissions-policy")).toBe(
              "camera=(), microphone=(), geolocation=(), interest-cohort=()",
            );
          }
        }),
      ),
  );

  it("strips trailing slashes in linear time across PostHog host and redirect URL helpers", () => {
    const manySlashes = "/".repeat(50_000);
    const startedAt = performance.now();

    expect(stripTrailingSlashes(`https://app.peal.example${manySlashes}`)).toBe(
      "https://app.peal.example",
    );
    expect(stripTrailingSlashes(manySlashes)).toBe("");
    expect(
      resolvePostHogApiHost({
        posthogApiHost: Option.some(`https://eu.posthog.com${manySlashes}`),
        posthogHost: "https://eu.i.posthog.com",
      }),
    ).toBe("https://eu.posthog.com");
    expect(
      resolvePostHogApiHost({
        posthogApiHost: Option.none(),
        posthogHost: `https://eu.i.posthog.com${manySlashes}`,
      }),
    ).toBe("https://eu.posthog.com");
    expect(
      resolveSafeAppRedirectUrl("/settings/billing", {
        fallbackPath: "/home",
        appUrl: `https://app.peal.example${manySlashes}`,
      }),
    ).toBe("https://app.peal.example/settings/billing");
    expect(
      resolveSafeAppRedirectUrl("https://evil.example/phish", {
        fallbackPath: "/home",
        appUrl: `https://app.peal.example${manySlashes}`,
      }),
    ).toBeNull();

    expect(performance.now() - startedAt).toBeLessThan(500);
  });
});
