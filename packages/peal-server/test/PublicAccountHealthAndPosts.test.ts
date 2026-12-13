import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_health_posts",
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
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

describe("public API social account health and external posts", () => {
  it.live(
    "reports token validity, missing scopes, and reconnect reasons without leaking secrets, and lists recent platform posts",
    () =>
      Effect.gen(function* () {
        const owner = yield* signUp("health-1");
        const workspaceId = WorkspaceId.make("ws-health-1");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic health workspace", slug: slugOf("health-1") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const apiKey = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:create",
          "post:schedule",
        ]);
        const auth = { authorization: `Bearer ${apiKey}`, "peal-workspace": workspaceId };

        // 1. Healthy Mastodon account with all required scopes
        const healthyConnect = yield* call(
          "POST",
          "/test/connect",
          { ...auth, origin },
          {
            workspaceId,
            platform: "mastodon",
            platformAccountId: "synthetic-masto-healthy",
            handle: "@healthy@fake.invalid",
            scopes: ["profile", "read:statuses", "write:statuses", "write:media"],
          },
        );
        assert.strictEqual(healthyConnect.status, 200);
        const healthyId: string = healthyConnect.body.socialAccountId;
        yield* until(
          call("GET", `/api/v1/social-accounts/${healthyId}`, auth),
          (res) => res.body?.status === "active",
        );

        // 2. Mastodon account missing write scopes
        const partialConnect = yield* call(
          "POST",
          "/test/connect",
          { ...auth, origin },
          {
            workspaceId,
            platform: "mastodon",
            platformAccountId: "synthetic-masto-partial",
            handle: "@partial@fake.invalid",
            scopes: ["read:statuses"],
          },
        );
        assert.strictEqual(partialConnect.status, 200);
        const partialId: string = partialConnect.body.socialAccountId;
        yield* until(
          call("GET", `/api/v1/social-accounts/${partialId}`, auth),
          (res) => res.body?.status === "active",
        );

        // Mark partial account's token rejected via internal API
        const internal = yield* SocialAccountsInternalApi.Client;
        yield* internal
          .RejectToken({
            accountId: SocialAccountId.make(partialId),
            generation: Generation.make(1),
            cause: "tokenRefused",
            issuedAt: null,
          })
          .pipe(Effect.orDie);
        yield* until(
          call("GET", `/api/v1/social-accounts/${partialId}/health`, auth),
          (res) => res.status === 200 && res.body?.reconnectNeeded === true,
        );

        // Inspect single account health (healthy)
        const healthyRes = yield* call("GET", `/api/v1/social-accounts/${healthyId}/health`, auth);
        assert.strictEqual(healthyRes.status, 200, JSON.stringify(healthyRes.body));
        assert.strictEqual(healthyRes.body.healthy, true);
        assert.strictEqual(healthyRes.body.tokenValid, true);
        assert.deepStrictEqual(healthyRes.body.missingScopes, []);
        assert.strictEqual(healthyRes.body.reconnectNeeded, false);
        assert.strictEqual(healthyRes.body.reconnectReason, null);
        // Never leaks access/refresh tokens
        assert.isFalse(JSON.stringify(healthyRes.body).includes("synthetic-fake-token"));

        // Inspect single account health (rejected + missing scopes)
        const partialRes = yield* call("GET", `/api/v1/social-accounts/${partialId}/health`, auth);
        assert.strictEqual(partialRes.status, 200, JSON.stringify(partialRes.body));
        assert.strictEqual(partialRes.body.healthy, false);
        assert.strictEqual(partialRes.body.tokenValid, false);
        assert.strictEqual(partialRes.body.reconnectNeeded, true);
        assert.strictEqual(partialRes.body.reconnectReason, "tokenRejected");
        assert.isTrue(partialRes.body.missingScopes.includes("write:statuses"));
        assert.isTrue(partialRes.body.missingScopes.includes("write:media"));
        assert.isTrue(partialRes.body.missingScopes.includes("profile"));

        // Workspace-wide health summary
        const summaryRes = yield* call("GET", "/api/v1/social-accounts/health", auth);
        assert.strictEqual(summaryRes.status, 200, JSON.stringify(summaryRes.body));
        assert.strictEqual(summaryRes.body.summary.total, 2);
        assert.strictEqual(summaryRes.body.summary.healthy, 1);
        assert.strictEqual(summaryRes.body.summary.unhealthy, 1);
        assert.strictEqual(summaryRes.body.summary.reconnectNeeded, 1);
        assert.strictEqual(summaryRes.body.items.length, 2);

        // Publish two posts on healthyId so external posts endpoint returns them with pagination
        for (const index of [1, 2]) {
          const created = yield* call(
            "POST",
            "/api/v1/posts",
            { ...auth, "idempotency-key": `synthetic-ext-post-${index}` },
            {
              content: { parts: [{ text: `Synthetic published post ${index}` }] },
              targets: [{ socialAccountId: healthyId }],
              schedule: { type: "now" },
            },
          );
          assert.strictEqual(created.status, 200, JSON.stringify(created.body));
          yield* until(
            call("GET", `/api/v1/posts/${created.body.id}`, auth),
            (res) => res.body?.targets?.[0]?.status === "published",
          );
        }

        // Page 1 (limit=1)
        const page1 = yield* call(
          "GET",
          `/api/v1/social-accounts/${healthyId}/posts?limit=1`,
          auth,
        );
        assert.strictEqual(page1.status, 200, JSON.stringify(page1.body));
        assert.strictEqual(page1.body.items.length, 1);
        assert.strictEqual(page1.body.items[0].text, "Synthetic published post 2");
        assert.isNotNull(page1.body.nextCursor);

        // Page 2 using nextCursor
        const page2 = yield* call(
          "GET",
          `/api/v1/social-accounts/${healthyId}/posts?limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
          auth,
        );
        assert.strictEqual(page2.status, 200, JSON.stringify(page2.body));
        assert.strictEqual(page2.body.items.length, 1);
        assert.strictEqual(page2.body.items[0].text, "Synthetic published post 1");
        assert.strictEqual(page2.body.nextCursor, null);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
