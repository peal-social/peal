import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { ExternalSync } from "../src/Analytics/ExternalSync.ts";
import { FakeMetrics, fakeMetrics } from "../src/Analytics/FakeMetrics.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// End-to-end tests for external-post syncing:
// - POST /api/v1/analytics/posts/sync-external (live, guarded by SocialAccountGate + per-account rate limit)
// - GET /api/v1/analytics/external-posts & GET /api/v1/analytics/posts?source=external|peal|all
// - Deduplication against Peal posts, re-sync updates, retention enforcement, scheduled syncAll, and EraseWorkspace.

const served = () => {
  const fake = fakeMetrics(true);
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    Layer.mergeAll(outsideInMemory(), fake),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.jobs, fake, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
        }),
      ),
    ),
  );
};

const getJson = (path: string, headers: Record<string, string>) =>
  HttpClientRequest.get(path).pipe(
    HttpClientRequest.setHeaders(headers),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({
        status: response.status,
        body: JSON.parse(text) as any,
      })),
    ),
  );

const postJson = (path: string, headers: Record<string, string>, payload: unknown) =>
  HttpClientRequest.post(path).pipe(
    HttpClientRequest.setHeaders(headers),
    HttpClientRequest.bodyJsonUnsafe(payload),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({
        status: response.status,
        body: JSON.parse(text) as any,
      })),
    ),
  );

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  Effect.exit(read).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("20 millis"),
      until: (exit) => Exit.isSuccess(exit) && done(exit.value),
      times: 500,
    }),
    Effect.flatMap((exit) => exit),
  );

describe("external-post syncing (/api/v1/analytics/external-posts & /posts/sync-external)", () => {
  it.live(
    "imports external posts, deduplicates Peal posts, enforces retention and per-account rate limit",
    () =>
      Effect.gen(function* () {
        const ws = "ws-ext-sync";
        const wsId = WorkspaceId.make(ws);
        const owner = yield* openWorkspace(ws);
        const auth = yield* keyOf(owner, ws, ["analytics:read"]);
        const noAnalyticsAuth = yield* keyOf(owner, ws, ["post:read"]);

        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        const vault = yield* TokenVault;
        const snapshots = yield* Snapshots;
        const fake = yield* FakeMetrics;
        const sync = yield* ExternalSync;

        // Connect a synthetic Pinterest account (90-day retention cap makes expiry easy to test).
        const accountId = SocialAccountId.make("acc-ext-pinterest");
        const generation = yield* vault.save(
          accountId,
          "pinterest",
          { accessToken: "synthetic-ext-token", refreshToken: null },
          "signIn",
        );
        const claim = claimOf(wsId, "pinterest", "synthetic-pin-user");
        yield* socialAccounts
          .ConnectAccount(
            {
              accountId,
              claim,
              workspaceId: wsId,
              platform: "pinterest",
              login: null,
              platformAccountId: "synthetic-pin-user",
              handle: "@synthetic-pin",
              displayName: "Synthetic Pin",
              avatarUrl: null,
              scopes: [],
              lifetime: { _tag: "Lasting" },
              generation: Generation.make(generation),
            },
            { headers: Headers.fromInput(browser(owner, ws)), consistency: "strong" },
          )
          .pipe(Effect.orDie);

        yield* until(
          socialAccounts.Access.get(accountId, { atLeast: [] }),
          (access) => access !== null && access._tag === "Connected",
        );
        yield* snapshots.putSocialAccount({
          socialAccountId: accountId,
          workspaceId: wsId,
          platform: "pinterest",
        });

        const now = yield* DateTime.now;
        const twoDaysAgo = DateTime.subtract(now, { days: 2 });
        const fiveDaysAgo = DateTime.subtract(now, { days: 5 });
        const hundredDaysAgo = DateTime.subtract(now, { days: 100 });
        const fromDay = DateTime.formatIsoDateUtc(DateTime.subtract(now, { days: 10 }));
        const toDay = DateTime.formatIsoDateUtc(DateTime.add(now, { days: 1 }));

        // Seed an existing Peal-published post on the same account.
        yield* snapshots.putPost({
          targetId: PostTargetId.make("target-peal-1"),
          postId: PostId.make("post-peal-1"),
          workspaceId: wsId,
          socialAccountId: accountId,
          platform: "pinterest",
          platformPostId: "pin-peal-1",
          permalink: "https://pinterest.test/pin/peal-1",
          publishedAt: fiveDaysAgo,
          source: "peal",
        });
        yield* snapshots.savePost(PostTargetId.make("target-peal-1"), now, {
          likes: 5,
          comments: 1,
          shares: 0,
          quotes: null,
          impressions: 100,
          clicks: 4,
          reach: null,
          saves: 2,
          views: null,
        });

        // Platform returns: 1 already-tracked Peal post, 1 new external post, 1 expired post (>90 days).
        yield* fake.setExternalPosts(accountId, [
          {
            platformPostId: "pin-peal-1",
            permalink: "https://pinterest.test/pin/peal-1",
            publishedAt: fiveDaysAgo,
            metrics: {
              likes: 999,
              comments: 999,
              shares: 0,
              quotes: null,
              impressions: 999,
              clicks: null,
              reach: null,
              saves: null,
              views: null,
            },
          },
          {
            platformPostId: "pin-ext-1",
            permalink: "https://pinterest.test/pin/ext-1",
            publishedAt: twoDaysAgo,
            metrics: {
              likes: 25,
              comments: 3,
              shares: 2,
              quotes: null,
              impressions: 500,
              clicks: 12,
              reach: null,
              saves: 10,
              views: null,
            },
          },
          {
            platformPostId: "pin-expired-1",
            permalink: "https://pinterest.test/pin/expired-1",
            publishedAt: hundredDaysAgo,
            metrics: null,
          },
        ]);

        // Permission check: token without analytics:read is forbidden.
        const forbidden = yield* postJson(
          "/api/v1/analytics/posts/sync-external",
          noAnalyticsAuth,
          {},
        );
        assert.strictEqual(forbidden.status, 403);
        assert.strictEqual(forbidden.body.code, "forbidden");

        // Unknown socialAccountId returns 404.
        const unknown = yield* postJson("/api/v1/analytics/posts/sync-external", auth, {
          socialAccountId: "acc-does-not-exist",
        });
        assert.strictEqual(unknown.status, 404);
        assert.strictEqual(unknown.body.code, "social_account_not_found");

        // First live sync succeeds and imports only the non-expired external post.
        const synced = yield* postJson("/api/v1/analytics/posts/sync-external", auth, {
          socialAccountId: accountId,
          maxPosts: 20,
        });
        assert.strictEqual(synced.status, 200, JSON.stringify(synced.body));
        assert.deepStrictEqual(synced.body.totals, {
          imported: 1,
          updated: 0,
          skippedExisting: 1,
          skippedExpired: 1,
        });
        assert.strictEqual(synced.body.accounts[0].status, "synced");

        // Second immediate manual sync for the same account hits per-account 429 rate limit.
        const throttled = yield* postJson("/api/v1/analytics/posts/sync-external", auth, {
          socialAccountId: accountId,
        });
        assert.strictEqual(throttled.status, 429);
        assert.strictEqual(throttled.body.code, "rate_limited");
        assert.isNumber(throttled.body.retryAfterSeconds);

        // GET /api/v1/analytics/external-posts lists only external posts (reading snapshot store).
        const extList = yield* getJson(
          `/api/v1/analytics/external-posts?from=${fromDay}&to=${toDay}`,
          auth,
        );
        assert.strictEqual(extList.status, 200);
        assert.strictEqual(extList.body.items.length, 1);
        assert.strictEqual(extList.body.items[0].platformPostId, "pin-ext-1");
        assert.strictEqual(extList.body.items[0].source, "external");
        assert.isNull(extList.body.items[0].postId);
        assert.strictEqual(extList.body.items[0].metrics.likes, 25);
        assert.strictEqual(extList.body.items[0].metrics.engagementRate, 8);

        // GET /api/v1/analytics/posts?source=peal|external|all partitions cleanly and never overwrote Peal post.
        const pealList = yield* getJson(
          `/api/v1/analytics/posts?from=${fromDay}&to=${toDay}&source=peal`,
          auth,
        );
        assert.strictEqual(pealList.status, 200);
        assert.strictEqual(pealList.body.items.length, 1);
        assert.strictEqual(pealList.body.items[0].platformPostId, "pin-peal-1");
        assert.strictEqual(pealList.body.items[0].metrics.likes, 5);

        const allList = yield* getJson(
          `/api/v1/analytics/posts?from=${fromDay}&to=${toDay}&source=all`,
          auth,
        );
        assert.strictEqual(allList.status, 200);
        assert.strictEqual(allList.body.items.length, 2);

        // Scheduled syncAll updates existing external post inline metrics without duplicating rows.
        yield* fake.setExternalPosts(accountId, [
          {
            platformPostId: "pin-ext-1",
            permalink: "https://pinterest.test/pin/ext-1",
            publishedAt: twoDaysAgo,
            metrics: {
              likes: 40,
              comments: 5,
              shares: 5,
              quotes: null,
              impressions: 500,
              clicks: 15,
              reach: null,
              saves: 10,
              views: null,
            },
          },
        ]);
        const scheduled = yield* sync.syncAll(DateTime.add(now, { minutes: 5 }));
        assert.strictEqual(scheduled.imported, 0);
        assert.strictEqual(scheduled.updated, 1);

        const updatedExt = yield* getJson(
          `/api/v1/analytics/external-posts?from=${fromDay}&to=${toDay}`,
          auth,
        );
        assert.strictEqual(updatedExt.body.items.length, 1);
        assert.strictEqual(updatedExt.body.items[0].metrics.likes, 40);

        // EraseWorkspace guarantees remain intact: erased workspace stores nothing on sync.
        yield* snapshots.eraseWorkspace(wsId);
        const afterErase = yield* sync.syncAll(DateTime.add(now, { minutes: 10 }));
        assert.strictEqual(afterErase.accounts, 0);
        assert.strictEqual(afterErase.imported, 0);
      }).pipe(Effect.provide(served())),
    30_000,
  );
});
