import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { MentionId } from "peal-domain-inbox/Mention/Mention.id";
import { MentionStore } from "peal-domain-inbox/Mention/MentionStore";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import { ReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { ThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { encodePublicConversationId } from "../src/Public/MessagesGroupLive.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// End-to-end tests of all 7 Unified Inbox Analytics endpoints (`/api/v1/analytics/inbox/*`):
// volume, heatmap, source-breakdown, response-time, top-accounts, conversations, and
// conversations/:conversationId — including timezone bucketing, pagination, workspace
// isolation, and verifying zero outboundMessages metering. Synthetic data only.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ STRIPE_SECRET_KEY: "sk_test_synthetic" })),
    ),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers?: Record<string, string>) =>
  (headers === undefined ? request : HttpClientRequest.setHeaders(request, headers)).pipe(
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const at = (iso: string) => DateTime.makeUnsafe(iso);
const ws = WorkspaceId.make("ws-public-inbox-analytics");
const otherWs = WorkspaceId.make("ws-public-inbox-analytics-other");

describe("the Inbox Analytics API (/api/v1/analytics/inbox/*)", () => {
  it.live(
    "serves volume, heatmap, source-breakdown, response-time, top-accounts, conversations, and single conversation with workspace isolation and zero outbound metering",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const apiKey = yield* keyOf(ownerSession, ws, ["inbox:read", "messages:read"]);
        const otherSession = yield* openWorkspace(otherWs);
        const otherKey = yield* keyOf(otherSession, otherWs, ["inbox:read", "messages:read"]);

        const igAccount = SocialAccountId.make("sa-an-ig");
        const gbpAccount = SocialAccountId.make("sa-an-gbp");
        const conv1Id = ConversationId.make(`${igAccount}/conv-1`);
        const conv2Id = ConversationId.make(`${igAccount}/conv-2`);
        const conv3Id = ConversationId.make(`${igAccount}/conv-3`);
        const pubConv1 = encodePublicConversationId(conv1Id);

        const conversations = yield* ConversationStore;
        const comments = yield* CommentStore;
        const threads = yield* ThreadIndex;
        const reviews = yield* ReviewStore;
        const mentions = yield* MentionStore;

        // Seed 3 Instagram conversations across 2026-12-04 and 2026-12-05
        yield* conversations.write({
          socialAccountId: igAccount,
          at: at("2026-12-05T12:30:00Z"),
          since: at("2026-12-01T00:00:00Z"),
          listedWhole: true,
          conversations: [
            {
              conversation: {
                conversationId: conv1Id,
                workspaceId: ws,
                socialAccountId: igAccount,
                platform: "instagram",
                platformConversationId: "conv-1",
                participants: [{ platformId: "ig-1", handle: "@one", displayName: "One" }],
                request: false,
                revision: "r1",
              },
              complete: true,
              deleted: [],
              messages: [
                // 2026-12-05T02:00:00Z (Saturday 02:00 UTC = Friday 21:00 EST)
                {
                  platformMessageId: "m1-a",
                  fromSocialAccount: false,
                  senderId: "ig-1",
                  text: "Question 1",
                  sentAt: at("2026-12-05T02:00:00Z"),
                  files: 0,
                },
                // First response: 60s
                {
                  platformMessageId: "m1-b",
                  fromSocialAccount: true,
                  senderId: "acct",
                  text: "Answer 1",
                  sentAt: at("2026-12-05T02:01:00Z"),
                  files: 0,
                },
                {
                  platformMessageId: "m1-c",
                  fromSocialAccount: false,
                  senderId: "ig-1",
                  text: "Follow up",
                  sentAt: at("2026-12-05T02:03:00Z"),
                  files: 0,
                },
                // Resolution: 300s from first inbound
                {
                  platformMessageId: "m1-d",
                  fromSocialAccount: true,
                  senderId: "acct",
                  text: "Solved!",
                  sentAt: at("2026-12-05T02:05:00Z"),
                  files: 0,
                },
              ],
            },
            {
              conversation: {
                conversationId: conv2Id,
                workspaceId: ws,
                socialAccountId: igAccount,
                platform: "instagram",
                platformConversationId: "conv-2",
                participants: [{ platformId: "ig-2", handle: "@two", displayName: "Two" }],
                request: false,
                revision: "r2",
              },
              complete: true,
              deleted: [],
              messages: [
                {
                  platformMessageId: "m2-a",
                  fromSocialAccount: false,
                  senderId: "ig-2",
                  text: "Question 2",
                  sentAt: at("2026-12-05T10:00:00Z"),
                  files: 0,
                },
                // First response & resolution: 180s
                {
                  platformMessageId: "m2-b",
                  fromSocialAccount: true,
                  senderId: "acct",
                  text: "Answer 2",
                  sentAt: at("2026-12-05T10:03:00Z"),
                  files: 0,
                },
              ],
            },
            {
              conversation: {
                conversationId: conv3Id,
                workspaceId: ws,
                socialAccountId: igAccount,
                platform: "instagram",
                platformConversationId: "conv-3",
                participants: [{ platformId: "ig-3", handle: "@three", displayName: "Three" }],
                request: false,
                revision: "r3",
              },
              complete: true,
              deleted: [],
              messages: [
                {
                  platformMessageId: "m3-a",
                  fromSocialAccount: false,
                  senderId: "ig-3",
                  text: "Question 3",
                  sentAt: at("2026-12-05T12:00:00Z"),
                  files: 0,
                },
                // First response: 600s, still active (unresolved)
                {
                  platformMessageId: "m3-b",
                  fromSocialAccount: true,
                  senderId: "acct",
                  text: "Answer 3",
                  sentAt: at("2026-12-05T12:10:00Z"),
                  files: 0,
                },
              ],
            },
          ],
        });
        yield* conversations.setStatus(conv1Id, "archived");
        yield* conversations.setStatus(conv2Id, "archived");

        // Seed 1 IG comment, 1 IG mention, and 2 GBP reviews
        const threadId = ThreadId.make("thr-an-1");
        yield* threads.follow({
          threadId,
          workspaceId: ws,
          socialAccountId: igAccount,
          platform: "instagram",
          postId: PostId.make("post-an-1"),
          platformPostId: "ig-p-an-1",
          publishedAt: at("2026-12-04T08:00:00Z"),
          nextReadAt: at("2026-12-06T08:00:00Z"),
        });
        yield* comments.write({
          threadId,
          at: at("2026-12-04T12:00:00Z"),
          complete: true,
          comments: [
            {
              commentId: CommentId.make(`${threadId}/cm-1`),
              threadId,
              workspaceId: ws,
              socialAccountId: igAccount,
              platformCommentId: "cm-1",
              parentId: null,
              author: null,
              authorKey: null,
              fromSocialAccount: false,
              text: "Great post",
              permalink: null,
              writtenAt: at("2026-12-04T12:00:00Z"),
            },
          ],
        });
        yield* mentions.upsert([
          {
            mentionId: MentionId.make(`${igAccount}/mn-1`),
            workspaceId: ws,
            socialAccountId: igAccount,
            platform: "instagram",
            platformMentionId: "mn-1",
            kind: "media",
            mediaId: "m-1",
            commentId: null,
            author: null,
            text: "Tagged!",
            permalink: null,
            mentionedAt: at("2026-12-04T15:00:00Z"),
            receivedAt: at("2026-12-04T15:00:00Z"),
            repliedAt: null,
            lastReplyId: null,
          },
        ]);
        yield* reviews.write({
          socialAccountId: gbpAccount,
          at: at("2026-12-04T16:00:00Z"),
          complete: true,
          reviews: [
            {
              reviewId: ReviewId.make(`${gbpAccount}/rv-1`),
              workspaceId: ws,
              socialAccountId: gbpAccount,
              platform: "googleBusiness",
              platformReviewId: "rv-1",
              reviewer: "Reviewer 1",
              stars: 5,
              recommendationType: null,
              text: "Awesome",
              photos: 0,
              updatedAt: at("2026-12-04T16:00:00Z"),
              locationReply: null,
            },
            {
              reviewId: ReviewId.make(`${gbpAccount}/rv-2`),
              workspaceId: ws,
              socialAccountId: gbpAccount,
              platform: "googleBusiness",
              platformReviewId: "rv-2",
              reviewer: "Reviewer 2",
              stars: 4,
              recommendationType: null,
              text: "Very nice",
              photos: 0,
              updatedAt: at("2026-12-05T16:00:00Z"),
              locationReply: null,
            },
          ],
        });

        const rangeQ = "from=2026-12-04&to=2026-12-05";

        // 1. Volume
        const vol = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/volume?${rangeQ}`),
          apiKey,
        );
        assert.strictEqual(vol.status, 200, JSON.stringify(vol.body));
        assert.deepStrictEqual(vol.body.totals, {
          inbound: 4,
          outbound: 4,
          comments: 1,
          reviews: 2,
          mentions: 1,
          total: 12,
        });
        assert.strictEqual(vol.body.days.length, 2);

        // Invalid range & invalid timezone return 400
        const badRange = yield* call(
          HttpClientRequest.get("/api/v1/analytics/inbox/volume?from=2026-12-10&to=2026-12-01"),
          apiKey,
        );
        assert.strictEqual(badRange.status, 400);
        const badTz = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/volume?${rangeQ}&timeZone=Mars/Olympus`),
          apiKey,
        );
        assert.strictEqual(badTz.status, 400);

        // 2. Heatmap (UTC vs America/New_York)
        const hmNy = yield* call(
          HttpClientRequest.get(
            `/api/v1/analytics/inbox/heatmap?${rangeQ}&timeZone=America/New_York`,
          ),
          apiKey,
        );
        assert.strictEqual(hmNy.status, 200);
        assert.strictEqual(hmNy.body.cells.length, 168);
        assert.strictEqual(hmNy.body.total, 12);
        // 4 messages from conv1 between 02:00-02:05Z Saturday -> Friday (5) 21:00 EST
        const fri21 = hmNy.body.cells.find((c: any) => c.dayOfWeek === 5 && c.hour === 21);
        assert.strictEqual(fri21.count, 4);

        // 3. Source breakdown
        const src = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/source-breakdown?${rangeQ}`),
          apiKey,
        );
        assert.strictEqual(src.status, 200);
        assert.strictEqual(src.body.total, 12);
        assert.deepStrictEqual(
          src.body.byKind.map((k: any) => [k.kind, k.count]),
          [
            ["dm", 8],
            ["comment", 1],
            ["review", 2],
            ["mention", 1],
          ],
        );
        assert.strictEqual(src.body.byPlatform[0].platform, "instagram");
        assert.strictEqual(src.body.byPlatform[0].total, 10);
        assert.strictEqual(src.body.byPlatform[1].platform, "googleBusiness");
        assert.strictEqual(src.body.byPlatform[1].total, 2);

        // 4. Response time (first response: 60, 180, 600 -> median 180, p95 600, avg 280; resolution: 180, 300 -> median 240, p95 300)
        const rt = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/response-time?${rangeQ}`),
          apiKey,
        );
        assert.strictEqual(rt.status, 200);
        assert.strictEqual(rt.body.conversationsAnalyzed, 3);
        assert.strictEqual(rt.body.respondedCount, 3);
        assert.strictEqual(rt.body.medianFirstResponseSeconds, 180);
        assert.strictEqual(rt.body.p95FirstResponseSeconds, 600);
        assert.strictEqual(rt.body.avgFirstResponseSeconds, 280);
        assert.strictEqual(rt.body.resolvedCount, 2);
        assert.strictEqual(rt.body.medianResolutionSeconds, 240);
        assert.strictEqual(rt.body.p95ResolutionSeconds, 300);

        // 5. Top accounts
        const top = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/top-accounts?${rangeQ}&limit=5`),
          apiKey,
        );
        assert.strictEqual(top.status, 200);
        assert.strictEqual(top.body.items.length, 2);
        assert.strictEqual(top.body.items[0].socialAccountId, igAccount);
        assert.strictEqual(top.body.items[0].total, 10);
        assert.strictEqual(top.body.items[0].medianFirstResponseSeconds, 180);
        assert.strictEqual(top.body.items[1].socialAccountId, gbpAccount);
        assert.strictEqual(top.body.items[1].total, 2);

        // 6. Paginated conversations analytics (limit=2 -> 2 items + cursor -> 1 item)
        const page1 = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/conversations?${rangeQ}&limit=2`),
          apiKey,
        );
        assert.strictEqual(page1.status, 200);
        assert.strictEqual(page1.body.items.length, 2);
        assert.isString(page1.body.nextCursor);
        const page2 = yield* call(
          HttpClientRequest.get(
            `/api/v1/analytics/inbox/conversations?${rangeQ}&limit=2&cursor=${page1.body.nextCursor}`,
          ),
          apiKey,
        );
        assert.strictEqual(page2.status, 200);
        assert.strictEqual(page2.body.items.length, 1);
        assert.isNull(page2.body.nextCursor);

        // 7. Single conversation analytics + workspace isolation
        const detail = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/conversations/${pubConv1}`),
          apiKey,
        );
        assert.strictEqual(detail.status, 200, JSON.stringify(detail.body));
        assert.strictEqual(detail.body.conversationId, pubConv1);
        assert.strictEqual(detail.body.status, "archived");
        assert.strictEqual(detail.body.inboundCount, 2);
        assert.strictEqual(detail.body.outboundCount, 2);
        assert.strictEqual(detail.body.firstResponseSeconds, 60);
        assert.strictEqual(detail.body.resolutionSeconds, 300);
        assert.strictEqual(detail.body.turnCount, 4);
        assert.strictEqual(detail.body.averageReplyGapSeconds, 90);

        const crossWs = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/conversations/${pubConv1}`),
          otherKey,
        );
        assert.strictEqual(crossWs.status, 404);

        const otherVol = yield* call(
          HttpClientRequest.get(`/api/v1/analytics/inbox/volume?${rangeQ}`),
          otherKey,
        );
        assert.strictEqual(otherVol.status, 200);
        assert.strictEqual(otherVol.body.totals.total, 0);

        // Zero outboundMessages metered by analytics reads!
        const usage = yield* call(HttpClientRequest.get("/api/v1/usage"), ownerHeaders);
        assert.strictEqual(usage.status, 200);
        assert.strictEqual(usage.body.meters.outboundMessages.used, 0);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
