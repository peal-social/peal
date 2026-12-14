import { createHmac } from "node:crypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { ConnectionTokens } from "../src/Ads/ConnectionTokens.ts";
import { FakeNetwork } from "../src/Ads/FakeNetwork.ts";
import { servePeal } from "../src/Http.ts";
import { AccountDirectory } from "../src/Inbox/AccountDirectory.ts";
import { FakeInbox, plantComments } from "../src/Inbox/FakeInbox.ts";
import { sweepComments } from "../src/Inbox/Sweeps.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { encodePublicCommentId } from "../src/Public/CommentsGroupLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, join, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// End-to-end tests of `/api/v1/inbox/comments` over a real HTTP server,
// Better Auth API keys, and the in-memory inbox + FakeInbox. Synthetic data only.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers?: Record<string, string>) =>
  (headers === undefined ? request : HttpClientRequest.setHeaders(request, headers)).pipe(
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const connectAccount = (
  workspaceId: WorkspaceId,
  platform: Platform,
  name: string,
  ownerHeaders: Record<string, string>,
) =>
  Effect.gen(function* () {
    const accounts = yield* SocialAccountsInternalApi.Client;
    const vault = yield* TokenVault;
    const socialAccountId = SocialAccountId.make(`sa-${name}`);
    const savedGeneration = yield* vault.save(
      socialAccountId,
      platform,
      {
        accessToken: `synthetic-token-${name}`,
        refreshToken: null,
        account: { id: `platform-account-${name}`, server: null },
        lifetime: { _tag: "Lasting" },
      },
      "signIn",
    );
    const generation = Generation.make(savedGeneration);
    yield* accounts
      .ConnectAccount(
        {
          accountId: socialAccountId,
          workspaceId,
          platform,
          login: null,
          claim: yield* claimOf(workspaceId, platform, `platform-account-${name}`),
          platformAccountId: `platform-account-${name}`,
          handle: `@${name}`,
          displayName: `Synthetic ${name}`,
          avatarUrl: null,
          scopes: [],
          lifetime: { _tag: "Lasting" },
          generation,
        },
        { headers: ownerHeaders, consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* eventually(
      accounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie),
      (access) => access?._tag === "Connected",
    );

    return socialAccountId;
  });

const ws = WorkspaceId.make("ws-public-comments");
const otherWs = WorkspaceId.make("ws-public-comments-other");

describe("the public comments API (/api/v1/inbox/comments)", () => {
  it.live(
    "lists threads with filters and partialFailures, reads nested comments with capabilities, replies (with Idempotency-Key & Facebook attachmentUrl), posts top-level comments, hides/unhides, deletes, archives/reopens, sends private replies, and confirms unconfirmed replies",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const fullKey = yield* keyOf(ownerSession, ws, [
          "inbox:read",
          "inbox:reply",
          "messages:read",
          "messages:send",
        ]);
        const readOnlyKey = yield* keyOf(ownerSession, ws, ["inbox:read"]);
        const viewerSession = yield* join(ws, "viewer", "viewer");
        const viewerHeaders = browser(viewerSession, ws);

        const fbAccount = yield* connectAccount(ws, "facebook", "fb-page", ownerHeaders);
        const brokenAccount = yield* connectAccount(ws, "x", "x-broken", ownerHeaders);

        // Mark brokenAccount as reconnectNeeded so partialFailures surfaces it.
        const accountsInternal = yield* SocialAccountsInternalApi.Client;
        yield* accountsInternal
          .RejectToken(
            {
              accountId: brokenAccount,
              generation: Generation.make(1),
              cause: "tokenRefused",
              issuedAt: null,
            },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // Turn on messages for fbAccount (in person) so private replies work.
        const inboxMember = yield* InboxApi.Client;
        yield* inboxMember
          .TurnOnMessages(
            { socialAccountId: fbAccount, workspaceId: ws },
            { headers: ownerHeaders, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // Follow a Facebook post thread and plant comments (1 fresh, 1 old > 7d, 1 nested reply from account).
        const now = yield* DateTime.now;
        const postId = PostId.make("post-fb-1");
        const threadId = ThreadId.make("target-fb-1");
        const platformPostId = "fb-post-100";
        const inboxInternal = yield* InboxInternalApi.Client;
        yield* inboxInternal
          .FollowThread(
            {
              threadId,
              workspaceId: ws,
              socialAccountId: fbAccount,
              postId,
              platformPostId,
              platform: "facebook",
              publishedAt: DateTime.subtractDuration(now, Duration.hours(2)),
            },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const fake = yield* FakeInbox;
        const freshAt = DateTime.subtractDuration(now, Duration.minutes(30));
        const replyAt = DateTime.subtractDuration(now, Duration.minutes(20));
        const oldAt = DateTime.subtractDuration(now, Duration.days(8));

        yield* fake.change(
          plantComments(platformPostId, [
            {
              platformCommentId: "fb-c-fresh",
              parentId: null,
              author: { platformId: "u-1", handle: "", displayName: "Synthetic Alice" },
              fromSocialAccount: false,
              text: "Love this product!",
              permalink: "https://facebook.com/post/100?comment_id=fb-c-fresh",
              writtenAt: freshAt,
            },
            {
              platformCommentId: "fb-c-nested",
              parentId: "fb-c-fresh",
              author: {
                platformId: "platform-account-fb-page",
                handle: "",
                displayName: "Synthetic fb-page",
              },
              fromSocialAccount: true,
              text: "Thanks Alice!",
              permalink: null,
              writtenAt: replyAt,
            },
            {
              platformCommentId: "fb-c-old",
              parentId: null,
              author: { platformId: "u-2", handle: "", displayName: "Synthetic Bob" },
              fromSocialAccount: false,
              text: "Old question",
              permalink: null,
              writtenAt: oldAt,
            },
          ]),
        );

        yield* sweepComments(now);

        // 1. GET /api/v1/inbox/comments — list with partialFailures and filters.
        const listed = yield* eventually(
          call(HttpClientRequest.get("/api/v1/inbox/comments"), fullKey),
          ({ body }) => body.items?.length === 1 && body.items[0]?.commentCount === 2,
        );
        assert.strictEqual(listed.status, 200);
        assert.strictEqual(listed.body.items[0].id, threadId);
        assert.strictEqual(listed.body.items[0].postId, postId);
        assert.strictEqual(listed.body.items[0].platformPostId, platformPostId);
        assert.strictEqual(listed.body.items[0].platform, "facebook");
        assert.strictEqual(listed.body.items[0].status, "open");
        assert.strictEqual(listed.body.items[0].isAd, false);
        assert.deepStrictEqual(listed.body.partialFailures, [
          { socialAccountId: brokenAccount, platform: "x", reason: "reconnectNeeded" },
        ]);

        // Filters: minComments, platform, status.
        const filteredEmpty = yield* call(
          HttpClientRequest.get("/api/v1/inbox/comments?minComments=5"),
          fullKey,
        );
        assert.strictEqual(filteredEmpty.status, 200);
        assert.deepStrictEqual(filteredEmpty.body.items, []);

        const filteredPlatform = yield* call(
          HttpClientRequest.get("/api/v1/inbox/comments?platform=facebook&status=open"),
          fullKey,
        );
        assert.strictEqual(filteredPlatform.status, 200);
        assert.strictEqual(filteredPlatform.body.items.length, 1);
        assert.deepStrictEqual(filteredPlatform.body.partialFailures, []);

        // 2. GET /api/v1/inbox/comments/{postId} — by Peal postId, with nested replies & capabilities.
        const got = yield* call(HttpClientRequest.get(`/api/v1/inbox/comments/${postId}`), fullKey);
        assert.strictEqual(got.status, 200);
        assert.strictEqual(got.body.thread.id, threadId);
        assert.strictEqual(got.body.items.length, 2);
        const freshComment = got.body.items.find((c: any) => c.platformCommentId === "fb-c-fresh");
        const oldComment = got.body.items.find((c: any) => c.platformCommentId === "fb-c-old");
        assert.isDefined(freshComment);
        assert.isDefined(oldComment);
        assert.strictEqual(freshComment.canReply, true);
        assert.strictEqual(freshComment.canHide, true);
        assert.strictEqual(freshComment.canDelete, true);
        assert.strictEqual(freshComment.canPrivateReply, true);
        assert.strictEqual(freshComment.isHidden, false);
        assert.strictEqual(freshComment.archived, false);
        assert.strictEqual(freshComment.replies.length, 1);
        assert.strictEqual(freshComment.replies[0].platformCommentId, "fb-c-nested");
        assert.strictEqual(freshComment.replies[0].fromSocialAccount, true);
        // Old comment (>7d) cannot receive a private reply.
        assert.strictEqual(oldComment.canPrivateReply, false);
        // URL-safe id has no slash.
        assert.isFalse(freshComment.id.includes("/"));

        // 3. POST /api/v1/inbox/comments/{postId} — reply with Idempotency-Key + Facebook attachmentUrl.
        const replyReq = HttpClientRequest.post(`/api/v1/inbox/comments/${postId}`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            commentId: freshComment.id,
            text: "Thanks with photo!",
            attachmentUrl: "https://cdn.example.com/thanks.jpg",
          }),
        );
        const replied1 = yield* call(replyReq, {
          ...fullKey,
          "idempotency-key": "synthetic-reply-key-1",
        });
        assert.strictEqual(replied1.status, 200, JSON.stringify(replied1.body));
        assert.strictEqual(replied1.body.commentId, freshComment.id);
        assert.strictEqual(replied1.body.threadId, threadId);

        // Replaying with the exact same Idempotency-Key returns the same replyId and never double-replies.
        const replied2 = yield* call(replyReq, {
          ...fullKey,
          "idempotency-key": "synthetic-reply-key-1",
        });
        assert.strictEqual(replied2.status, 200);
        assert.strictEqual(replied2.body.replyId, replied1.body.replyId);

        // Wait for saga delivery to settle on FakeInbox.
        yield* eventually(
          fake.state,
          (state) => state.sent.filter((s) => s.kind === "reply").length === 1,
        );

        // 4. POST /api/v1/inbox/comments/{postId} without commentId — top-level post comment!
        const topLevel = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${postId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              text: "Pinned note from our team!",
              attachmentUrl: "https://cdn.example.com/banner.png",
            }),
          ),
          { ...fullKey, "idempotency-key": "synthetic-top-level-1" },
        );
        assert.strictEqual(topLevel.status, 200, JSON.stringify(topLevel.body));
        assert.strictEqual(topLevel.body.commentId, null);
        assert.strictEqual(topLevel.body.threadId, threadId);
        yield* eventually(
          fake.state,
          (state) => state.sent.filter((s) => s.kind === "reply").length === 2,
        );

        // 5. Hide and unhide comment.
        const hidden = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${postId}/${freshComment.id}/hide`),
          fullKey,
        );
        assert.strictEqual(hidden.status, 200);
        assert.strictEqual(hidden.body.action, "hide");

        const afterHide = yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${postId}`), fullKey),
          ({ body }) => body.items?.find((c: any) => c.id === freshComment.id)?.isHidden === true,
        );
        assert.strictEqual(afterHide.status, 200);

        const unhidden = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/comments/${postId}/${freshComment.id}/hide`),
          fullKey,
        );
        assert.strictEqual(unhidden.status, 200);
        assert.strictEqual(unhidden.body.action, "unhide");

        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${postId}`), fullKey),
          ({ body }) => body.items?.find((c: any) => c.id === freshComment.id)?.isHidden === false,
        );

        // 6. Archive and reopen comment.
        const archived = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${postId}/${freshComment.id}/archive`),
          fullKey,
        );
        assert.strictEqual(archived.status, 200);
        assert.strictEqual(archived.body.archived, true);

        const reopened = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/comments/${postId}/${freshComment.id}/archive`),
          fullKey,
        );
        assert.strictEqual(reopened.status, 200);
        assert.strictEqual(reopened.body.archived, false);

        // 7. Private reply: fresh succeeds, second returns deterministic 409 private_reply_exists, old returns 409 private_reply_not_possible.
        const priv1 = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${postId}/${freshComment.id}/private-reply`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ text: "Sent you a DM!" })),
          { ...fullKey, "idempotency-key": "synthetic-priv-1" },
        );
        assert.strictEqual(priv1.status, 200, JSON.stringify(priv1.body));

        const privDup = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${postId}/${freshComment.id}/private-reply`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ text: "Second DM" })),
          fullKey,
        );
        assert.strictEqual(privDup.status, 409);
        assert.strictEqual(privDup.body.code, "private_reply_exists");

        const privOld = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${postId}/${oldComment.id}/private-reply`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ text: "Too late" })),
          fullKey,
        );
        assert.strictEqual(privOld.status, 409);
        assert.strictEqual(privOld.body.code, "private_reply_not_possible");
        assert.strictEqual(privOld.body.reason, "tooOld");

        // 8. Unconfirmed reply + /confirm settlement.
        yield* fake.set({ _tag: "lose" });
        const lostReply = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${postId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              commentId: oldComment.id,
              text: "Might have gone out",
            }),
          ),
          fullKey,
        );
        assert.strictEqual(lostReply.status, 200);
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${postId}`), fullKey),
          ({ body }) =>
            body.items
              ?.find((c: any) => c.id === oldComment.id)
              ?.outgoingReplies?.some(
                (r: any) => r.id === lostReply.body.replyId && r.status === "unconfirmed",
              ),
        );
        yield* fake.set({ _tag: "answer" });
        const confirmed = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${postId}/${oldComment.id}/confirm`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ replyId: lostReply.body.replyId, found: true }),
          ),
          fullKey,
        );
        assert.strictEqual(confirmed.status, 200, JSON.stringify(confirmed.body));
        assert.strictEqual(confirmed.body.status, "sent");

        // 9. Delete comment.
        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/comments/${postId}/${oldComment.id}`),
          fullKey,
        );
        assert.strictEqual(deleted.status, 200);
        assert.strictEqual(deleted.body.action, "delete");

        // 10. Permissions & cross-workspace isolation.
        const readOnlyReply = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${postId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ commentId: freshComment.id, text: "Denied" }),
          ),
          readOnlyKey,
        );
        assert.strictEqual(readOnlyReply.status, 403);
        assert.strictEqual(readOnlyReply.body.code, "forbidden");

        const viewerRead = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/comments/${postId}`),
          viewerHeaders,
        );
        assert.strictEqual(viewerRead.status, 200);

        yield* openWorkspace(otherWs);
        const outsiderSession = yield* join(otherWs, "admin", "outsider");
        const outsider = browser(outsiderSession, otherWs);
        const stranger = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/comments/${postId}`),
          outsider,
        );
        assert.strictEqual(stranger.status, 404);
        assert.strictEqual(stranger.body.code, "thread_not_found");

        // Sanity check that helper matches exact encoding.
        assert.strictEqual(
          freshComment.id,
          encodePublicCommentId(`${threadId}/fb-c-fresh` as never),
        );
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "attaches external posts (including slash-bearing Bluesky AT-URIs) on demand and exposes Meta ad comments under /api/v1/inbox/comments and /api/v1/ads/:adId/comments",
    () =>
      Effect.gen(function* () {
        const extWs = WorkspaceId.make("ws-public-comments-ext");
        const ownerSession = yield* openWorkspace(extWs);
        const ownerHeaders = browser(ownerSession, extWs);
        const fullKey = yield* keyOf(ownerSession, extWs, ["inbox:read", "inbox:reply"]);

        const fbAccount = yield* connectAccount(extWs, "facebook", "fb-ext-page", ownerHeaders);
        const bskyAccount = yield* connectAccount(extWs, "bluesky", "bsky-ext", ownerHeaders);

        const fake = yield* FakeInbox;
        const now = yield* DateTime.now;
        const externalPostId = "fb-external-post-42";
        const blueskyUri = "at://did:plc:synthetic/app.bsky.feed.post/3k2ext";
        const metaAdStoryId = "platform-account-fb-ext-page_998877";
        const metaAdId = "meta-ad-12021";

        yield* fake.change(
          plantComments(externalPostId, [
            {
              platformCommentId: "ext-c-1",
              parentId: null,
              author: { platformId: "u-ext-1", handle: "", displayName: "Synthetic External" },
              fromSocialAccount: false,
              text: "Saw this on Facebook outside Peal!",
              permalink: "https://facebook.com/post/42?comment_id=ext-c-1",
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(10)),
            },
          ]),
        );
        yield* fake.change(
          plantComments(blueskyUri, [
            {
              platformCommentId: "at://did:plc:synthetic/app.bsky.feed.post/reply1",
              parentId: null,
              author: {
                platformId: "did:plc:synthetic",
                handle: "synthetic.bsky.social",
                displayName: "Synthetic Sky",
              },
              fromSocialAccount: false,
              text: "Hello from Bluesky!",
              permalink: null,
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(5)),
            },
          ]),
        );
        yield* fake.change(
          plantComments(metaAdStoryId, [
            {
              platformCommentId: "ad-c-1",
              parentId: null,
              author: { platformId: "u-ad-1", handle: "", displayName: "Synthetic Prospect" },
              fromSocialAccount: false,
              text: "Is this ad offer still available?",
              permalink: "https://facebook.com/ad/998877?comment_id=ad-c-1",
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(3)),
            },
          ]),
        );

        // 1. Attach external Facebook post on demand via platformPostId + socialAccountId.
        const extComments = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/comments/${externalPostId}?socialAccountId=${fbAccount}`,
          ),
          fullKey,
        );
        assert.strictEqual(extComments.status, 200, JSON.stringify(extComments.body));
        assert.strictEqual(extComments.body.thread.postId, null);
        assert.strictEqual(extComments.body.thread.platformPostId, externalPostId);
        assert.strictEqual(extComments.body.thread.isAd, false);
        assert.strictEqual(extComments.body.items.length, 1);
        assert.strictEqual(extComments.body.items[0].text, "Saw this on Facebook outside Peal!");

        // Reply to the external post comment on demand.
        const extReply = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${externalPostId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: fbAccount,
              commentId: extComments.body.items[0].id,
              text: "Thanks for reaching out!",
            }),
          ),
          { ...fullKey, "idempotency-key": "ext-reply-1" },
        );
        assert.strictEqual(extReply.status, 200, JSON.stringify(extReply.body));
        assert.strictEqual(extReply.body.threadId, extComments.body.thread.id);

        // 2. Attach slash-bearing Bluesky AT-URI via `external` sentinel + query param.
        const bskyComments = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/comments/external?socialAccountId=${bskyAccount}&platformPostId=${encodeURIComponent(blueskyUri)}`,
          ),
          fullKey,
        );
        assert.strictEqual(bskyComments.status, 200, JSON.stringify(bskyComments.body));
        assert.strictEqual(bskyComments.body.thread.platformPostId, blueskyUri);
        assert.strictEqual(bskyComments.body.items.length, 1);
        assert.strictEqual(bskyComments.body.items[0].text, "Hello from Bluesky!");

        // 3. Connect a Meta ad account with a synthetic AdStory and test unified + /api/v1/ads/:adId/comments.
        const fakeAds = yield* FakeNetwork;
        const networkAccountId = NetworkAccountId.make("meta:9001");
        const adAccountId = adAccountIdOf(extWs, networkAccountId);
        const connectionId = ConnectionId.make("conn-meta-ext-1");
        yield* fakeAds.adStoriesAs(networkAccountId, [
          {
            adId: metaAdId,
            platform: "facebook",
            platformAccountId: "platform-account-fb-ext-page",
            platformPostId: metaAdStoryId,
            createdAt: now,
          },
        ]);
        const adTokens = yield* ConnectionTokens;
        yield* adTokens.save(connectionId, "meta", Redacted.make("synthetic-meta-ads-token"));
        const adsInternal = yield* AdsInternalApi.Client;
        yield* adsInternal
          .RecordSignIn(
            {
              connectionId,
              workspaceId: extWs,
              network: "meta",
              userId: UserId.make(ownerSession.userId),
            },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        yield* adsInternal
          .ConnectAdAccount(
            {
              adAccountId,
              connectionId,
              connectedBy: UserId.make(ownerSession.userId),
              name: "Synthetic Meta Ad Account",
              currency: Currency.make("EUR"),
              timeZone: TimeZone.make("Europe/Paris"),
              status: "active",
            },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const adAccountIndex = yield* AccountIndex;
        yield* eventually(adAccountIndex.page(extWs, { after: null, take: 10 }), (page) =>
          page.entries.some((row) => row.adAccountId === adAccountId),
        );

        // Unified listing with isAd=true discovers and returns the Meta ad thread.
        const adThreads = yield* call(
          HttpClientRequest.get("/api/v1/inbox/comments?isAd=true"),
          fullKey,
        );
        assert.strictEqual(adThreads.status, 200, JSON.stringify(adThreads.body));
        assert.strictEqual(adThreads.body.items.length, 1);
        assert.strictEqual(adThreads.body.items[0].isAd, true);
        assert.strictEqual(adThreads.body.items[0].adId, metaAdId);
        assert.strictEqual(adThreads.body.items[0].platformPostId, metaAdStoryId);

        // Dedicated GET /api/v1/ads/:adId/comments.
        const adComments = yield* call(
          HttpClientRequest.get(`/api/v1/ads/${metaAdId}/comments`),
          fullKey,
        );
        assert.strictEqual(adComments.status, 200, JSON.stringify(adComments.body));
        assert.strictEqual(adComments.body.thread.isAd, true);
        assert.strictEqual(adComments.body.thread.adId, metaAdId);
        assert.strictEqual(adComments.body.items.length, 1);
        assert.strictEqual(adComments.body.items[0].text, "Is this ad offer still available?");

        // Dedicated POST /api/v1/ads/:adId/comments (reply).
        const adReply = yield* call(
          HttpClientRequest.post(`/api/v1/ads/${metaAdId}/comments`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              commentId: adComments.body.items[0].id,
              text: "Yes! Still live this week.",
            }),
          ),
          { ...fullKey, "idempotency-key": "ad-reply-1" },
        );
        assert.strictEqual(adReply.status, 200, JSON.stringify(adReply.body));
        assert.strictEqual(adReply.body.commentId, adComments.body.items[0].id);

        // Dedicated DELETE /api/v1/ads/:adId/comments/:commentId.
        const adDelete = yield* call(
          HttpClientRequest.delete(
            `/api/v1/ads/${metaAdId}/comments/${adComments.body.items[0].id}`,
          ),
          fullKey,
        );
        assert.strictEqual(adDelete.status, 200, JSON.stringify(adDelete.body));
        assert.strictEqual(adDelete.body.action, "delete");
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "likes/unlikes comments and posts, sets YouTube moderation statuses, and enforces deleteOwn",
    () =>
      Effect.gen(function* () {
        const reactWs = WorkspaceId.make("ws-public-comments-react");
        const ownerSession = yield* openWorkspace(reactWs);
        const ownerHeaders = browser(ownerSession, reactWs);
        const fullKey = yield* keyOf(ownerSession, reactWs, ["inbox:read", "inbox:reply"]);

        const fbAccount = yield* connectAccount(reactWs, "facebook", "fb-react-page", ownerHeaders);
        const ytAccount = yield* connectAccount(
          reactWs,
          "youtube",
          "yt-react-channel",
          ownerHeaders,
        );

        const fake = yield* FakeInbox;
        const now = yield* DateTime.now;
        const fbPostId = "fb-react-post-1";
        const ytVideoId = "yt-react-video-1";

        yield* fake.change(
          plantComments(fbPostId, [
            {
              platformCommentId: "fb-rc-1",
              parentId: null,
              author: { platformId: "fb-u1", handle: "fb-u1", displayName: "Synthetic Fan" },
              fromSocialAccount: false,
              text: "Great launch!",
              permalink: null,
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(5)),
            },
          ]),
        );
        yield* fake.change(
          plantComments(ytVideoId, [
            {
              platformCommentId: "yt-rc-other",
              parentId: null,
              author: { platformId: "yt-u1", handle: "@viewer", displayName: "Viewer" },
              fromSocialAccount: false,
              text: "Needs review",
              permalink: null,
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(10)),
            },
            {
              platformCommentId: "yt-rc-own",
              parentId: null,
              author: { platformId: "yt-ch", handle: "@channel", displayName: "Channel" },
              fromSocialAccount: true,
              text: "Pinned note from creator",
              permalink: null,
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(5)),
            },
          ]),
        );

        // Attach Facebook thread and inspect comment capabilities.
        const fbGet = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/comments/${fbPostId}?socialAccountId=${fbAccount}`),
          fullKey,
        );
        assert.strictEqual(fbGet.status, 200, JSON.stringify(fbGet.body));
        const fbThreadId = fbGet.body.thread.id;
        const fbComment = fbGet.body.items[0];
        assert.strictEqual(fbComment.canLike, true);
        assert.strictEqual(fbComment.isLiked, false);
        assert.strictEqual(fbComment.moderationStatus, null);

        // Like & unlike the Facebook comment.
        const likeCommentRes = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${fbThreadId}/${fbComment.id}/like`),
          { ...fullKey, "idempotency-key": "like-cmt-1" },
        );
        assert.strictEqual(likeCommentRes.status, 200, JSON.stringify(likeCommentRes.body));
        assert.strictEqual(likeCommentRes.body.action, "like");
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${fbThreadId}`), fullKey),
          (res) => res.body.items[0]?.isLiked === true,
        );

        const unlikeCommentRes = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/comments/${fbThreadId}/${fbComment.id}/like`),
          fullKey,
        );
        assert.strictEqual(unlikeCommentRes.status, 200, JSON.stringify(unlikeCommentRes.body));
        assert.strictEqual(unlikeCommentRes.body.action, "unlike");
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${fbThreadId}`), fullKey),
          (res) => res.body.items[0]?.isLiked === false,
        );

        // Like & unlike the Facebook post.
        const likePostRes = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/posts/${fbThreadId}/like`),
          { ...fullKey, "idempotency-key": "like-post-1" },
        );
        assert.strictEqual(likePostRes.status, 200, JSON.stringify(likePostRes.body));
        assert.strictEqual(likePostRes.body.action, "like");

        const unlikePostRes = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/posts/${fbThreadId}/like`),
          fullKey,
        );
        assert.strictEqual(unlikePostRes.status, 200, JSON.stringify(unlikePostRes.body));
        assert.strictEqual(unlikePostRes.body.action, "unlike");

        // Explicit YouTube moderation status is rejected on Facebook with 409.
        const fbYtMod = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${fbThreadId}/${fbComment.id}/moderation`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ status: "heldForReview" })),
          fullKey,
        );
        assert.strictEqual(fbYtMod.status, 409, JSON.stringify(fbYtMod.body));
        assert.strictEqual(fbYtMod.body.code, "moderation_unavailable");

        // Attach YouTube thread and inspect capabilities.
        const ytGet = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/comments/${ytVideoId}?socialAccountId=${ytAccount}`),
          fullKey,
        );
        assert.strictEqual(ytGet.status, 200, JSON.stringify(ytGet.body));
        const ytThreadId = ytGet.body.thread.id;
        const ytOther = ytGet.body.items.find(
          (item: { platformCommentId: string }) => item.platformCommentId === "yt-rc-other",
        );
        const ytOwn = ytGet.body.items.find(
          (item: { platformCommentId: string }) => item.platformCommentId === "yt-rc-own",
        );
        assert.strictEqual(ytOther.canLike, false);
        assert.strictEqual(ytOther.canDelete, false);
        assert.strictEqual(ytOwn.canDelete, true);

        // Liking a YouTube comment or post returns 409 reaction_unavailable.
        const ytLikeCmt = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${ytThreadId}/${ytOther.id}/like`),
          fullKey,
        );
        assert.strictEqual(ytLikeCmt.status, 409, JSON.stringify(ytLikeCmt.body));
        assert.strictEqual(ytLikeCmt.body.code, "reaction_unavailable");

        const ytLikePost = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/posts/${ytThreadId}/like`),
          fullKey,
        );
        assert.strictEqual(ytLikePost.status, 409, JSON.stringify(ytLikePost.body));
        assert.strictEqual(ytLikePost.body.code, "reaction_unavailable");

        // API keys cannot moderate or delete YouTube comments (in-person human consent required).
        const apiKeyHoldRes = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${ytThreadId}/${ytOther.id}/moderation`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ status: "heldForReview" })),
          fullKey,
        );
        assert.strictEqual(apiKeyHoldRes.status, 403, JSON.stringify(apiKeyHoldRes.body));

        // Set explicit YouTube moderation statuses in person: heldForReview -> published.
        const holdRes = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${ytThreadId}/${ytOther.id}/moderation`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ status: "heldForReview" })),
          ownerHeaders,
        );
        assert.strictEqual(holdRes.status, 200, JSON.stringify(holdRes.body));
        assert.strictEqual(holdRes.body.moderationStatus, "heldForReview");
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${ytThreadId}`), fullKey),
          (res) => {
            const item = res.body.items.find(
              (c: { platformCommentId: string }) => c.platformCommentId === "yt-rc-other",
            );
            return item?.moderationStatus === "heldForReview" && item?.isHidden === true;
          },
        );

        const pubRes = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${ytThreadId}/${ytOther.id}/moderation`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ status: "published" })),
          ownerHeaders,
        );
        assert.strictEqual(pubRes.status, 200, JSON.stringify(pubRes.body));
        assert.strictEqual(pubRes.body.moderationStatus, "published");
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${ytThreadId}`), fullKey),
          (res) => {
            const item = res.body.items.find(
              (c: { platformCommentId: string }) => c.platformCommentId === "yt-rc-other",
            );
            return item?.moderationStatus === "published" && item?.isHidden === false;
          },
        );

        // Delete enforcement in person: cannot delete someone else's YouTube comment, can delete own.
        const delOther = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/comments/${ytThreadId}/${ytOther.id}`),
          ownerHeaders,
        );
        assert.strictEqual(delOther.status, 409, JSON.stringify(delOther.body));
        assert.strictEqual(delOther.body.code, "moderation_unavailable");

        const delOwn = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/comments/${ytThreadId}/${ytOwn.id}`),
          ownerHeaders,
        );
        assert.strictEqual(delOwn.status, 200, JSON.stringify(delOwn.body));
        assert.strictEqual(delOwn.body.action, "delete");
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "pins/unpins TikTok Business comments, rejects pin on other platforms, and ingests signed TikTok comment webhooks",
    () =>
      Effect.gen(function* () {
        const ttWs = WorkspaceId.make("ws-public-comments-tiktok");
        const ownerSession = yield* openWorkspace(ttWs);
        const ownerHeaders = browser(ownerSession, ttWs);
        const fullKey = yield* keyOf(ownerSession, ttWs, ["inbox:read", "inbox:reply"]);

        const ttAccount = yield* connectAccount(ttWs, "tiktok", "tt-biz-1", ownerHeaders);
        const fbAccount = yield* connectAccount(ttWs, "facebook", "fb-nopin", ownerHeaders);

        const fake = yield* FakeInbox;
        const now = yield* DateTime.now;
        const ttVideoId = "tt-video-555";
        const fbPostId = "fb-nopin-post-1";

        yield* fake.change(
          plantComments(ttVideoId, [
            {
              platformCommentId: "tt-top-1",
              parentId: null,
              author: { platformId: "tt-u1", handle: "@ttfan", displayName: "TT Fan" },
              fromSocialAccount: false,
              text: "Pin me please!",
              permalink: null,
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(5)),
            },
            {
              platformCommentId: "tt-rep-1",
              parentId: "tt-top-1",
              author: { platformId: "tt-u2", handle: "@ttfan2", displayName: "TT Fan 2" },
              fromSocialAccount: false,
              text: "Nested reply",
              permalink: null,
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(2)),
            },
          ]),
        );
        yield* fake.change(
          plantComments(fbPostId, [
            {
              platformCommentId: "fb-np-1",
              parentId: null,
              author: { platformId: "fb-u1", handle: "fb-u1", displayName: "FB User" },
              fromSocialAccount: false,
              text: "Cannot pin on FB",
              permalink: null,
              writtenAt: DateTime.subtractDuration(now, Duration.minutes(5)),
            },
          ]),
        );

        const directory = yield* AccountDirectory;
        yield* directory.remember("tiktok", "platform-account-tt-biz-1", ttAccount);

        // 1. Unsigned TikTok webhook is rejected with 401.
        const webhookBody = JSON.stringify({
          event: "comment.update",
          business_id: "platform-account-tt-biz-1",
          create_time: Math.floor(DateTime.toEpochMillis(now) / 1000),
          content: JSON.stringify({ video_id: ttVideoId, comment_id: "tt-top-1" }),
        });
        const unsignedWebhook = yield* call(
          HttpClientRequest.post("/api/platform-events/tiktok").pipe(
            HttpClientRequest.bodyText(webhookBody, "application/json"),
          ),
          {},
        );
        assert.strictEqual(unsignedWebhook.status, 401);

        // 2. Signed TikTok webhook attaches and refreshes the TikTok video thread on demand.
        const ts = Math.floor(DateTime.toEpochMillis(now) / 1000);
        const sig = createHmac("sha256", "synthetic-tiktok-webhook-secret")
          .update(`${ts}.${webhookBody}`)
          .digest("hex");
        const signedWebhook = yield* call(
          HttpClientRequest.post("/api/platform-events/tiktok").pipe(
            HttpClientRequest.bodyText(webhookBody, "application/json"),
          ),
          { "tiktok-signature": `t=${ts},s=${sig}` },
        );
        assert.strictEqual(signedWebhook.status, 200);

        // Thread is now listed automatically without any explicit attach call!
        const listed = yield* eventually(
          call(
            HttpClientRequest.get(
              `/api/v1/inbox/comments?platform=tiktok&socialAccountId=${ttAccount}`,
            ),
            fullKey,
          ),
          (res) => res.status === 200 && res.body.items.length === 1,
        );
        assert.strictEqual(listed.status, 200, JSON.stringify(listed.body));
        assert.strictEqual(listed.body.items.length, 1);
        const ttThreadId = listed.body.items[0].id;

        // Inspect capabilities: top-level canPin=true, nested reply canPin=false.
        const ttGet = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/comments/${ttThreadId}`),
          fullKey,
        );
        assert.strictEqual(ttGet.status, 200, JSON.stringify(ttGet.body));
        const topComment = ttGet.body.items[0];
        assert.strictEqual(topComment.canPin, true);
        assert.strictEqual(topComment.isPinned, false);
        assert.strictEqual(topComment.replies[0].canPin, false);

        // 3. Pin & unpin the TikTok top-level comment.
        const pinRes = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/comments/${ttThreadId}/${topComment.id}/pin`),
          { ...fullKey, "idempotency-key": "pin-tt-1" },
        );
        assert.strictEqual(pinRes.status, 200, JSON.stringify(pinRes.body));
        assert.strictEqual(pinRes.body.action, "pin");
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${ttThreadId}`), fullKey),
          (res) => res.body.items[0]?.isPinned === true,
        );

        const unpinRes = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/comments/${ttThreadId}/${topComment.id}/pin`),
          fullKey,
        );
        assert.strictEqual(unpinRes.status, 200, JSON.stringify(unpinRes.body));
        assert.strictEqual(unpinRes.body.action, "unpin");
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/comments/${ttThreadId}`), fullKey),
          (res) => res.body.items[0]?.isPinned === false,
        );

        // 4. Pinning on Facebook returns 409 pin_unavailable.
        const fbGet = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/comments/${fbPostId}?socialAccountId=${fbAccount}`),
          fullKey,
        );
        assert.strictEqual(fbGet.status, 200);
        assert.strictEqual(fbGet.body.items[0].canPin, false);
        const fbPin = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/comments/${fbGet.body.thread.id}/${fbGet.body.items[0].id}/pin`,
          ),
          fullKey,
        );
        assert.strictEqual(fbPin.status, 409, JSON.stringify(fbPin.body));
        assert.strictEqual(fbPin.body.code, "pin_unavailable");
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
