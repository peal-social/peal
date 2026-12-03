import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { servePeal } from "../src/Http.ts";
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
          claim: claimOf(workspaceId, platform, `platform-account-${name}`),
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
        const viewerHeaders = browser(yield* join(ws, "viewer", "viewer"), ws);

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
        const outsider = browser(yield* join(otherWs, "admin", "outsider"), otherWs);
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
});
