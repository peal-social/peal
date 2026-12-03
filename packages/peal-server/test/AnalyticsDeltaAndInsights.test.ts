import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// End-to-end HTTP tests for PR 3:
// - GET /api/v1/analytics/delta (incremental warehouse sync with watermark cursor)
// - GET /api/v1/analytics/content-decay (elapsed-time performance curve)
// - GET /api/v1/analytics/posting-frequency (weekly posts vs engagement correlation)
// - GET /api/v1/webhooks/event-types includes `analytics.synced`

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.jobs, ports([]))),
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

const t = (iso: string) => DateTime.makeUnsafe(iso);
const day = (iso: string) => CalendarDay.make(iso);

describe("warehouse delta sync, derived insights, and analytics.synced webhook catalogue", () => {
  it.live(
    "streams incremental deltas, computes content-decay and posting-frequency, and lists analytics.synced",
    () =>
      Effect.gen(function* () {
        const ws = "ws-delta-insights";
        const wsId = WorkspaceId.make(ws);
        const owner = yield* openWorkspace(ws);
        const auth = yield* keyOf(owner, ws, ["analytics:read", "webhooks:read"]);

        const snapshots = yield* Snapshots;
        const acc = SocialAccountId.make("acc-delta-ig");
        yield* snapshots.putSocialAccount({
          socialAccountId: acc,
          workspaceId: wsId,
          platform: "instagram",
        });
        yield* snapshots.saveSocialAccount(acc, t("2026-10-05T12:00:00Z"), {
          counters: { followers: 500, following: 40, posts: 10 },
          days: [{ day: day("2026-10-05"), views: 300, reach: 200 }],
        });

        // Seed 3 weeks of posts with distinct refresh timestamps and multi-point timelines.
        const t1 = PostTargetId.make("target-d1");
        const t2 = PostTargetId.make("target-d2");
        const t3 = PostTargetId.make("target-d3");
        yield* snapshots.putPost({
          targetId: t1,
          postId: PostId.make("post-d1"),
          workspaceId: wsId,
          socialAccountId: acc,
          platform: "instagram",
          platformPostId: "ig-d1",
          permalink: "https://instagram.test/p/d1",
          publishedAt: t("2026-10-06T10:00:00Z"),
          source: "peal",
        });
        yield* snapshots.savePost(t1, t("2026-10-06T11:00:00Z"), {
          likes: 10,
          comments: 0,
          shares: 0,
          quotes: null,
          impressions: 100,
          clicks: null,
          reach: 80,
          saves: 0,
          views: 100,
        });
        yield* snapshots.savePost(t1, t("2026-10-07T10:00:00Z"), {
          likes: 50,
          comments: 0,
          shares: 0,
          quotes: null,
          impressions: 500,
          clicks: null,
          reach: 400,
          saves: 0,
          views: 500,
        });

        yield* snapshots.putPost({
          targetId: t2,
          postId: PostId.make("post-d2"),
          workspaceId: wsId,
          socialAccountId: acc,
          platform: "instagram",
          platformPostId: "ig-d2",
          permalink: "https://instagram.test/p/d2",
          publishedAt: t("2026-10-13T10:00:00Z"),
          source: "peal",
        });
        yield* snapshots.savePost(t2, t("2026-10-13T11:00:00Z"), {
          likes: 80,
          comments: 0,
          shares: 0,
          quotes: null,
          impressions: 800,
          clicks: null,
          reach: 600,
          saves: 0,
          views: 800,
        });

        yield* snapshots.putPost({
          targetId: t3,
          postId: null,
          workspaceId: wsId,
          socialAccountId: acc,
          platform: "instagram",
          platformPostId: "ig-d3",
          permalink: "https://instagram.test/p/d3",
          publishedAt: t("2026-10-20T10:00:00Z"),
          source: "external",
        });
        yield* snapshots.savePost(t3, t("2026-10-20T11:00:00Z"), {
          likes: 120,
          comments: 0,
          shares: 0,
          quotes: null,
          impressions: 1000,
          clicks: null,
          reach: 900,
          saves: 0,
          views: 1000,
        });

        // 1. Delta sync paginates incrementally and re-emits posts when later refreshed.
        const page1 = yield* getJson("/api/v1/analytics/delta?limit=2", auth);
        assert.strictEqual(page1.status, 200);
        assert.strictEqual(page1.body.posts.length, 2);
        assert.strictEqual(page1.body.socialAccounts.length, 1);
        assert.strictEqual(page1.body.hasMore, true);
        assert.deepStrictEqual(
          page1.body.posts.map((p: any) => p.targetId),
          [t1, t2],
        );

        const page2 = yield* getJson(
          `/api/v1/analytics/delta?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
          auth,
        );
        assert.strictEqual(page2.status, 200);
        assert.strictEqual(page2.body.posts.length, 1);
        assert.strictEqual(page2.body.posts[0].targetId, t3);
        assert.strictEqual(page2.body.socialAccounts.length, 0);
        assert.strictEqual(page2.body.hasMore, false);

        // Polling again with no changes returns empty arrays and preserves the watermark.
        const caughtUp = yield* getJson(
          `/api/v1/analytics/delta?cursor=${encodeURIComponent(page2.body.nextCursor)}`,
          auth,
        );
        assert.strictEqual(caughtUp.status, 200);
        assert.deepStrictEqual(caughtUp.body.posts, []);
        assert.deepStrictEqual(caughtUp.body.socialAccounts, []);
        assert.strictEqual(caughtUp.body.hasMore, false);

        // Refresh t1 later -> ONLY t1 re-appears in the next delta poll!
        yield* snapshots.savePost(t1, t("2026-10-21T10:00:00Z"), {
          likes: 65,
          comments: 0,
          shares: 0,
          quotes: null,
          impressions: 600,
          clicks: null,
          reach: 450,
          saves: 0,
          views: 600,
        });
        const updated = yield* getJson(
          `/api/v1/analytics/delta?cursor=${encodeURIComponent(caughtUp.body.nextCursor)}`,
          auth,
        );
        assert.strictEqual(updated.status, 200);
        assert.strictEqual(updated.body.posts.length, 1);
        assert.strictEqual(updated.body.posts[0].targetId, t1);
        assert.strictEqual(updated.body.posts[0].metrics.likes, 65);

        // Invalid cursor -> 400 invalid_cursor.
        const badCursor = yield* getJson("/api/v1/analytics/delta?cursor=bogus", auth);
        assert.strictEqual(badCursor.status, 400);
        assert.strictEqual(badCursor.body.code, "invalid_cursor");

        // 2. Content decay curve.
        const decay = yield* getJson(
          "/api/v1/analytics/content-decay?from=2026-10-05&to=2026-10-25",
          auth,
        );
        assert.strictEqual(decay.status, 200);
        assert.strictEqual(decay.body.totalPosts, 3);
        const bucket1h = decay.body.buckets.find((b: any) => b.label === "1h");
        assert.strictEqual(bucket1h.sampleSize, 3);
        assert.strictEqual(bucket1h.averageEngagement, 70);

        // 3. Posting frequency report.
        const freq = yield* getJson(
          "/api/v1/analytics/posting-frequency?from=2026-10-05&to=2026-10-25",
          auth,
        );
        assert.strictEqual(freq.status, 200);
        assert.strictEqual(freq.body.totalWeeks, 3);
        assert.strictEqual(freq.body.activeWeeks, 3);
        assert.strictEqual(freq.body.averagePostsPerWeek, 1);
        // Constant 1 post/week -> zero variance -> correlation must be null.
        assert.isNull(freq.body.correlation);

        // 4. Webhooks event-types catalogue includes analytics.synced.
        const eventTypes = yield* getJson("/api/v1/webhooks/event-types", auth);
        assert.strictEqual(eventTypes.status, 200);
        assert.isTrue(eventTypes.body.items.some((item: any) => item.type === "analytics.synced"));
      }).pipe(Effect.provide(served())),
  );
});
