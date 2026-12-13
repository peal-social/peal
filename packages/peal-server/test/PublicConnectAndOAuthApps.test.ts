import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import type { PlatformAdapter } from "../src/Platforms/Adapter.ts";
import { PlatformAdapters } from "../src/Platforms/Registry.ts";
import { browser, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

const servedWithOAuthMock = () => {
  const seenExchange: Array<{
    readonly redirectUri: string;
    readonly clientId: string | null;
    readonly clientSecret: string | null;
    readonly scopes: ReadonlyArray<string> | null;
  }> = [];

  const mockSlackOAuth: PlatformAdapter = {
    platform: "slack",
    capabilities: { server: false, threads: true, maxMedia: 10, lookUp: false },
    signIn: {
      _tag: "Redirect",
      start: ({ state, redirectUri, scopes, client }) =>
        Effect.sync(() => {
          const url = new URL("https://slack.example.invalid/oauth/v2/authorize");
          url.search = new URLSearchParams({
            client_id: client?.clientId ?? "peal-default-slack-client",
            redirect_uri: redirectUri,
            scope: (scopes ?? ["chat:write"]).join(","),
            state,
          }).toString();
          seenExchange.push({
            redirectUri,
            clientId: client?.clientId ?? null,
            clientSecret: null,
            scopes: scopes ?? null,
          });
          return { url: url.href, kept: "pkce-synthetic", server: null };
        }),
      complete: ({ redirectUri, client }) =>
        Effect.sync(() => {
          seenExchange.push({
            redirectUri,
            clientId: client?.clientId ?? null,
            clientSecret:
              client === undefined || client === null ? null : Redacted.value(client.clientSecret),
            scopes: null,
          });
          return [
            {
              platformAccountId: "T_SYNTHETIC/C_SYNTHETIC",
              handle: "#launches",
              displayName: "Synthetic Workspace",
              avatarUrl: null,
              secret: {
                accessToken: "synthetic-oauth-access-token",
                refreshToken: null,
                account: { id: "T_SYNTHETIC/C_SYNTHETIC", server: null },
              },
              lifetime: { _tag: "Lasting" },
              scopes: ["chat:write", "files:write", "pins:write"],
            },
          ];
        }),
    },
    publish: () => Effect.succeed({ _tag: "Live", platformPostId: "fake-1", permalink: null }),
    resume: () => Effect.succeed({ _tag: "Unknown", reason: "noResponse" }),
  };

  const baseOutside = outsideInMemory();
  const outside = Layer.unwrap(
    Effect.gen(function* () {
      const existing = yield* PlatformAdapters;

      return Layer.succeed(PlatformAdapters, {
        of: (platform) => (platform === "slack" ? mockSlackOAuth : existing.of(platform)),
        platforms: existing.platforms,
      });
    }),
  ).pipe(Layer.provideMerge(baseOutside));

  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outside,
  );
  const layer = servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_connect",
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
        }),
      ),
    ),
  );
  return { layer, seenExchange };
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.tap((final) =>
      done(final)
        ? Effect.void
        : Effect.die(new Error(`condition never met: ${JSON.stringify(final)}`)),
    ),
  );

describe("programmatic OAuth connect and BYO OAuth apps", () => {
  it.live(
    "manages BYO OAuth apps without leaking secrets and runs end-to-end programmatic OAuth & secret connections",
    () => {
      const { layer, seenExchange } = servedWithOAuthMock();
      return Effect.gen(function* () {
        const owner = yield* signUp("connect-1");
        const workspaceId = WorkspaceId.make("ws-connect-1");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic connect workspace", slug: slugOf("connect-1") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const apiKey = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
        ]);
        const auth = { authorization: `Bearer ${apiKey}`, "peal-workspace": workspaceId };

        // 1. List connectable platforms and capabilities
        const listedPlatforms = yield* call("GET", "/api/v1/connect/platforms", auth);
        assert.strictEqual(listedPlatforms.status, 200, JSON.stringify(listedPlatforms.body));
        const slackInfo = listedPlatforms.body.platforms.find(
          (p: { readonly platform: string }) => p.platform === "slack",
        );
        assert.strictEqual(slackInfo?.signIn, "oauth");

        // 2. Register a BYO OAuth app for Slack (never leaks clientSecret)
        const createdApp = yield* call(
          "POST",
          "/api/v1/oauth-apps",
          { ...auth, "idempotency-key": "synthetic-byo-create" },
          {
            platform: "slack",
            name: "Customer White-Label Slack App",
            clientId: "synthetic-customer-client-id",
            clientSecret: "synthetic-customer-client-secret-top-secret",
            redirectUri: "https://app.customer.example/oauth/callback",
            scopes: ["chat:write", "files:write", "pins:write"],
          },
        );
        assert.strictEqual(createdApp.status, 200, JSON.stringify(createdApp.body));
        assert.strictEqual(createdApp.body.clientId, "synthetic-customer-client-id");
        assert.isFalse(
          JSON.stringify(createdApp.body).includes("synthetic-customer-client-secret-top-secret"),
        );
        const oauthAppId: string = createdApp.body.id;

        // Idempotent replay returns same app id
        const replayedApp = yield* call(
          "POST",
          "/api/v1/oauth-apps",
          { ...auth, "idempotency-key": "synthetic-byo-create" },
          {
            platform: "slack",
            name: "Customer White-Label Slack App",
            clientId: "synthetic-customer-client-id",
            clientSecret: "synthetic-customer-client-secret-top-secret",
            redirectUri: "https://app.customer.example/oauth/callback",
            scopes: ["chat:write", "files:write", "pins:write"],
          },
        );
        assert.strictEqual(replayedApp.status, 200);
        assert.strictEqual(replayedApp.body.id, oauthAppId);

        // List & Get & Update BYO OAuth app
        const listApps = yield* call("GET", "/api/v1/oauth-apps", auth);
        assert.strictEqual(listApps.status, 200);
        assert.strictEqual(listApps.body.items.length, 1);

        const updatedApp = yield* call(
          "PATCH",
          `/api/v1/oauth-apps/${oauthAppId}`,
          { ...auth, "idempotency-key": "synthetic-byo-update" },
          { name: "Renamed White-Label Slack App" },
        );
        assert.strictEqual(updatedApp.status, 200);
        assert.strictEqual(updatedApp.body.name, "Renamed White-Label Slack App");

        // Reject unsafe non-HTTPS redirectUrl on connect start
        const badRedirect = yield* call(
          "POST",
          "/api/v1/connect/slack",
          { ...auth, "idempotency-key": "synthetic-bad-redirect" },
          { redirectUrl: "http://evil.example/cb" },
        );
        assert.strictEqual(badRedirect.status, 400);

        // 3. Start programmatic OAuth flow with custom redirectUrl + scopes + BYO oauthAppId
        const started = yield* call(
          "POST",
          "/api/v1/connect/slack",
          { ...auth, "idempotency-key": "synthetic-connect-start-1" },
          {
            redirectUrl: "https://app.customer.example/custom-callback",
            scopes: ["chat:write", "pins:write"],
            oauthAppId,
          },
        );
        assert.strictEqual(started.status, 200, JSON.stringify(started.body));
        assert.strictEqual(
          started.body.redirectUri,
          "https://app.customer.example/custom-callback",
        );
        const authUrl = new URL(started.body.url);
        assert.strictEqual(authUrl.searchParams.get("client_id"), "synthetic-customer-client-id");
        assert.strictEqual(
          authUrl.searchParams.get("redirect_uri"),
          "https://app.customer.example/custom-callback",
        );
        assert.strictEqual(authUrl.searchParams.get("scope"), "chat:write,pins:write");
        const state = authUrl.searchParams.get("state");
        assert.isNotNull(state);

        // 4. Complete OAuth callback programmatically
        const completed = yield* call(
          "POST",
          "/api/v1/connect/slack/callback",
          { ...auth, "idempotency-key": "synthetic-connect-cb-1" },
          { state, code: "synthetic-auth-code" },
        );
        assert.strictEqual(completed.status, 200, JSON.stringify(completed.body));
        assert.strictEqual(completed.body.status, "connected");
        assert.strictEqual(completed.body.socialAccountIds.length, 1);
        const connectedAccountId: string = completed.body.socialAccountIds[0];

        // Verify token exchange received the exact custom redirectUri AND decrypted BYO clientSecret
        const exchange = seenExchange.at(-1);
        assert.strictEqual(exchange?.redirectUri, "https://app.customer.example/custom-callback");
        assert.strictEqual(exchange?.clientId, "synthetic-customer-client-id");
        assert.strictEqual(exchange?.clientSecret, "synthetic-customer-client-secret-top-secret");

        // Wait for account admission to settle to active
        yield* until(
          call("GET", `/api/v1/social-accounts/${connectedAccountId}`, auth),
          (res) => res.body?.status === "active",
        );

        // 5. Reconnect the same account programmatically via reconnectAccountId
        const reconnectStart = yield* call(
          "POST",
          "/api/v1/connect/slack",
          { ...auth, "idempotency-key": "synthetic-connect-reconnect" },
          { reconnectAccountId: connectedAccountId, oauthAppId },
        );
        assert.strictEqual(reconnectStart.status, 200, JSON.stringify(reconnectStart.body));
        const reconnectState = new URL(reconnectStart.body.url).searchParams.get("state");
        assert.isNotNull(reconnectState);
        const reconnectCb = yield* call(
          "POST",
          "/api/v1/connect/slack/callback",
          { ...auth, "idempotency-key": "synthetic-connect-reconnect-cb" },
          { state: reconnectState, code: "synthetic-auth-code-2" },
        );
        assert.strictEqual(reconnectCb.status, 200, JSON.stringify(reconnectCb.body));
        assert.strictEqual(reconnectCb.body.socialAccountIds[0], connectedAccountId);

        // 6. Secret-based connect via /api/v1/connect/:platform/secret (Bluesky on FakePlatform)
        const secretConnected = yield* call(
          "POST",
          "/api/v1/connect/bluesky/secret",
          { ...auth, "idempotency-key": "synthetic-secret-connect" },
          { identifier: "synthetic.bsky.social", secret: "synthetic-app-password" },
        );
        assert.strictEqual(secretConnected.status, 200, JSON.stringify(secretConnected.body));
        assert.strictEqual(secretConnected.body.status, "connected");
        assert.strictEqual(secretConnected.body.accounts[0].handle, "@synthetic.bsky.social");

        // 7. Delete BYO OAuth app
        const deleted = yield* call("DELETE", `/api/v1/oauth-apps/${oauthAppId}`, {
          ...auth,
          "idempotency-key": "synthetic-byo-delete",
        });
        assert.strictEqual(deleted.status, 204);
        const afterDelete = yield* call("GET", `/api/v1/oauth-apps/${oauthAppId}`, auth);
        assert.strictEqual(afterDelete.status, 404);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});
