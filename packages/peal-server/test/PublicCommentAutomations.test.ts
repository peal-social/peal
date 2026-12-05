import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import {
  commentAutomationsCreate,
  commentAutomationsDelete,
  commentAutomationsGet,
  commentAutomationsList,
  commentAutomationsLogs,
  commentAutomationsPause,
  commentAutomationsResume,
  commentAutomationsUpdate,
} from "@peal-social/sdk";
import * as DateTime from "effect/DateTime";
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
import { FakeInbox, plantComments, plantFollowers } from "../src/Inbox/FakeInbox.ts";
import { sweepComments } from "../src/Inbox/Sweeps.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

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
      response.status === 204
        ? Effect.succeed({ status: response.status, body: null as any })
        : Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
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
    const savedGen = yield* vault.save(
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
          generation: Generation.make(savedGen),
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

describe("public REST API /api/v1/comment-automations", () => {
  it.live(
    "supports full CRUD, pause/resume, platform compliance 400s, execution logs & misses, and exports SDK methods",
    () =>
      Effect.gen(function* () {
        // Confirm generated SDK exports every comment-automations operation.
        assert.strictEqual(typeof commentAutomationsList, "function");
        assert.strictEqual(typeof commentAutomationsCreate, "function");
        assert.strictEqual(typeof commentAutomationsGet, "function");
        assert.strictEqual(typeof commentAutomationsUpdate, "function");
        assert.strictEqual(typeof commentAutomationsDelete, "function");
        assert.strictEqual(typeof commentAutomationsPause, "function");
        assert.strictEqual(typeof commentAutomationsResume, "function");
        assert.strictEqual(typeof commentAutomationsLogs, "function");

        const workspaceId = WorkspaceId.make("ws-pub-auto");
        const owner = yield* openWorkspace(workspaceId);
        const ownerHeaders = browser(owner, workspaceId);
        const auth = yield* keyOf(owner, workspaceId, ["inbox:read", "inbox:reply"]);

        const igAccount = yield* connectAccount(
          workspaceId,
          "instagram",
          "ig-pub-auto",
          ownerHeaders,
        );
        const mastodonAccount = yield* connectAccount(
          workspaceId,
          "mastodon",
          "masto-pub-auto",
          ownerHeaders,
        );
        const blueskyAccount = yield* connectAccount(
          workspaceId,
          "bluesky",
          "bsky-pub-auto",
          ownerHeaders,
        );

        // 1. Refuse DM fields on reply-only platform (Mastodon) with 400.
        const dmOnMasto = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: mastodonAccount,
              keywords: ["guide"],
              dm: { message: "Check DMs!" },
            }),
          ),
          auth,
        );
        assert.strictEqual(dmOnMasto.status, 400);
        assert.strictEqual(dmOnMasto.body.code, "dm_not_supported");

        // 1b. Create public-reply rule on Mastodon, then refuse adding DM via PATCH with 400.
        const mastoPublic = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: mastodonAccount,
              keywords: ["guide"],
              commentReply: { variations: ["Here is the public link!"] },
            }),
          ),
          auth,
        );
        assert.strictEqual(mastoPublic.status, 201);
        const mastoPatchDm = yield* call(
          HttpClientRequest.patch(`/api/v1/comment-automations/${mastoPublic.body.id}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              dm: { message: "Trying to add DM" },
            }),
          ),
          auth,
        );
        assert.strictEqual(mastoPatchDm.status, 400);
        assert.strictEqual(mastoPatchDm.body.code, "dm_not_supported");
        yield* call(
          HttpClientRequest.delete(`/api/v1/comment-automations/${mastoPublic.body.id}`),
          auth,
        );

        // 2. Refuse disallowed platform (Bluesky) with 400.
        const onBluesky = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: blueskyAccount,
              keywords: ["guide"],
              commentReply: { variations: ["Reply!"] },
            }),
          ),
          auth,
        );
        assert.strictEqual(onBluesky.status, 400);
        assert.strictEqual(onBluesky.body.code, "automation_not_possible");

        // 3. Create Comments-to-DM + public reply rule on Instagram (201).
        const created = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: igAccount,
              keywords: ["GUIDE", "link"],
              matchMode: "word",
              dm: { message: "Hey {{first_name}}, here is the guide!" },
              commentReply: { variations: ["Sent you a DM {{first_name}}!", "Check your inbox!"] },
              publicReplyPolicy: "after_dm",
              repeatPolicy: { type: "once" },
            }),
          ),
          { ...auth, "idempotency-key": "idem-create-1" },
        );
        assert.strictEqual(created.status, 201);
        const automationId = created.body.id as string;
        assert.strictEqual(created.body.status, "active");
        assert.deepStrictEqual(created.body.keywords, ["guide", "link"]);
        assert.strictEqual(created.body.matchMode, "word");
        assert.strictEqual(created.body.publicReplyPolicy, "after_dm");
        assert.deepStrictEqual(created.body.scope, {
          type: "social_account",
          socialAccountId: igAccount,
        });

        // 4. List & filter.
        const listed = yield* call(
          HttpClientRequest.get(
            `/api/v1/comment-automations?socialAccountId=${igAccount}&status=active`,
          ),
          auth,
        );
        assert.strictEqual(listed.status, 200);
        assert.strictEqual(listed.body.items.length, 1);
        assert.strictEqual(listed.body.items[0].id, automationId);

        // 5. Get single automation.
        const fetched = yield* call(
          HttpClientRequest.get(`/api/v1/comment-automations/${automationId}`),
          auth,
        );
        assert.strictEqual(fetched.status, 200);
        assert.strictEqual(fetched.body.id, automationId);

        // 6. Update keywords & matchMode.
        const updated = yield* call(
          HttpClientRequest.patch(`/api/v1/comment-automations/${automationId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              keywords: ["guide"],
              matchMode: "contains",
              repeatPolicy: { type: "cooldown", hours: 12 },
            }),
          ),
          auth,
        );
        assert.strictEqual(updated.status, 200);
        assert.deepStrictEqual(updated.body.keywords, ["guide"]);
        assert.strictEqual(updated.body.matchMode, "contains");
        assert.deepStrictEqual(updated.body.repeatPolicy, { type: "cooldown", hours: 12 });

        // 7. Follow a thread, turn on messages, plant matching + non-matching comments, and verify /logs!
        const inboxInternal = yield* InboxInternalApi.Client;
        const inbox = yield* InboxApi.Client;
        const fake = yield* FakeInbox;
        const threadId = ThreadId.make("thread-pub-auto-1");
        const postId = PostId.make("post-pub-auto-1");
        const now = yield* DateTime.now;
        yield* inboxInternal
          .FollowThread(
            {
              threadId,
              workspaceId,
              socialAccountId: igAccount,
              postId,
              platformPostId: "ig-media-pub-1",
              platform: "instagram",
              publishedAt: DateTime.subtract(now, { minutes: 5 }),
            },
            { commandId: `follow:${threadId}`, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        yield* inbox
          .TurnOnMessages(
            { socialAccountId: igAccount, workspaceId },
            { headers: ownerHeaders, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const afterStart = DateTime.add(yield* DateTime.now, { seconds: 2 });
        yield* fake.change(
          plantComments("ig-media-pub-1", [
            {
              platformCommentId: "ig-c-match",
              parentId: null,
              author: { platformId: "u-1", handle: "@noah", displayName: "Noah Reed" },
              fromSocialAccount: false,
              text: "Can I get the guidebooks?",
              permalink: null,
              writtenAt: afterStart,
            },
            {
              platformCommentId: "ig-c-miss",
              parentId: null,
              author: { platformId: "u-2", handle: "@mia", displayName: "Mia Chen" },
              fromSocialAccount: false,
              text: "Great photo!",
              permalink: null,
              writtenAt: DateTime.add(afterStart, { seconds: 1 }),
            },
          ]),
        );
        yield* sweepComments(DateTime.add(afterStart, { seconds: 5 }));

        const logs = yield* eventually(
          call(HttpClientRequest.get(`/api/v1/comment-automations/${automationId}/logs`), auth),
          (res) =>
            res.status === 200 &&
            res.body.items[0]?.status === "sent" &&
            res.body.items[0]?.publicReplyStatus === "sent",
        );
        assert.strictEqual(logs.body.items.length, 1);
        assert.strictEqual(logs.body.items[0].status, "sent");
        assert.strictEqual(logs.body.items[0].dmStatus, "sent");
        assert.strictEqual(logs.body.items[0].publicReplyStatus, "sent");
        assert.strictEqual(logs.body.misses.length, 1);
        assert.strictEqual(logs.body.misses[0].textSnippet, "Great photo!");

        // Filter logs by status=failed -> empty.
        const failedLogs = yield* call(
          HttpClientRequest.get(`/api/v1/comment-automations/${automationId}/logs?status=failed`),
          auth,
        );
        assert.strictEqual(failedLogs.status, 200);
        assert.strictEqual(failedLogs.body.items.length, 0);

        // 8. Pause & resume.
        const paused = yield* call(
          HttpClientRequest.post(`/api/v1/comment-automations/${automationId}/pause`),
          auth,
        );
        assert.strictEqual(paused.status, 200);
        assert.strictEqual(paused.body.status, "paused");

        const resumed = yield* call(
          HttpClientRequest.post(`/api/v1/comment-automations/${automationId}/resume`),
          auth,
        );
        assert.strictEqual(resumed.status, 200);
        assert.strictEqual(resumed.body.status, "active");

        // 9. Delete -> 204, removed from active list, GET shows ended.
        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/comment-automations/${automationId}`),
          auth,
        );
        assert.strictEqual(deleted.status, 204);

        const afterDelete = yield* call(HttpClientRequest.get("/api/v1/comment-automations"), auth);
        assert.strictEqual(afterDelete.status, 200);
        assert.strictEqual(afterDelete.body.items.length, 0);

        const ended = yield* call(
          HttpClientRequest.get(`/api/v1/comment-automations/${automationId}`),
          auth,
        );
        assert.strictEqual(ended.status, 200);
        assert.strictEqual(ended.body.status, "ended");
        assert.strictEqual(ended.body.endedReason, "stopped");

        // 10. Slice 3: External platformPostId scoping + rich DM + follower gate + like/hide side-effects!
        const fbAccount = yield* connectAccount(
          workspaceId,
          "facebook",
          "fb-pub-auto",
          ownerHeaders,
        );
        const gateOnFb = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: fbAccount,
              keywords: ["vip"],
              dm: { message: "VIP link" },
              audience: "followers_only",
            }),
          ),
          auth,
        );
        assert.strictEqual(gateOnFb.status, 400);
        assert.strictEqual(gateOnFb.body.code, "invalid_automation_action");

        const extPlatformPostId = "ig-external-media-99";
        yield* fake.change(plantFollowers({ "u-follower": true, "u-stranger": false }));
        yield* fake.change(plantComments(extPlatformPostId, []));

        const extRule = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: igAccount,
              platformPostId: extPlatformPostId,
              keywords: ["vip"],
              dm: {
                message: "Welcome {{first_name}}!",
                buttons: [{ type: "url", title: "Open", url: "https://example.com/vip" }],
                quickReplies: [{ title: "More", payload: "MORE" }],
              },
              audience: "followers_only",
              actions: ["like", "hide"],
              alsoMatchInDms: true,
            }),
          ),
          auth,
        );
        assert.strictEqual(extRule.status, 201);
        assert.deepStrictEqual(extRule.body.scope, {
          type: "platform_post",
          socialAccountId: igAccount,
          platformPostId: extPlatformPostId,
        });
        assert.strictEqual(extRule.body.audience, "followers_only");
        assert.deepStrictEqual(extRule.body.actions, ["like", "hide"]);
        assert.strictEqual(extRule.body.alsoMatchInDms, true);

        const extAfter = DateTime.add(yield* DateTime.now, { seconds: 2 });
        yield* fake.change(
          plantComments(extPlatformPostId, [
            {
              platformCommentId: "ig-ext-c1",
              parentId: null,
              author: { platformId: "u-stranger", handle: "@stranger", displayName: "Sam" },
              fromSocialAccount: false,
              text: "vip please",
              permalink: null,
              writtenAt: extAfter,
            },
            {
              platformCommentId: "ig-ext-c2",
              parentId: null,
              author: { platformId: "u-follower", handle: "@fan", displayName: "Ada Lovelace" },
              fromSocialAccount: false,
              text: "vip!",
              permalink: null,
              writtenAt: DateTime.add(extAfter, { seconds: 1 }),
            },
          ]),
        );
        // Advance past the initial attachExternalThread read's 10m cadence so sweepComments re-reads.
        yield* sweepComments(DateTime.add(extAfter, { minutes: 15 }));

        const extLogs = yield* eventually(
          call(HttpClientRequest.get(`/api/v1/comment-automations/${extRule.body.id}/logs`), auth),
          (res) =>
            res.status === 200 &&
            res.body.items.some((i: any) => i.status === "sent") &&
            res.body.items.some((i: any) => i.status === "gated"),
        );
        const gatedEntry = extLogs.body.items.find((i: any) => i.status === "gated");
        assert.strictEqual(gatedEntry?.failureCode, "notFollower");

        const sentState = yield* eventually(
          fake.state,
          (st) =>
            st.sent.some((s) => s.kind === "private" && s.text === "Welcome Ada!") &&
            st.sent.some((s) => s.kind === "moderate" && s.key === "like:comment:ig-ext-c2") &&
            st.sent.some(
              (s) => s.kind === "moderate" && s.key === "ig-ext-c2" && s.text === "hide",
            ),
        );
        const richPrivate = sentState.sent.find(
          (s) => s.kind === "private" && s.text === "Welcome Ada!",
        );
        assert.deepStrictEqual(richPrivate?.dmPayload, {
          buttons: [{ type: "url", title: "Open", url: "https://example.com/vip" }],
          quickReplies: [{ title: "More", payload: "MORE" }],
        });

        // 11. Slice 4: Cross-platform public auto-reply (TikTok, Threads, LinkedIn, YouTube) + X rejected + IG triggers!
        for (const platform of ["tiktok", "threads", "linkedin", "youtube"] as const) {
          const acc = yield* connectAccount(
            workspaceId,
            platform,
            `${platform}-pub-auto`,
            ownerHeaders,
          );
          // DM fields refused with 400 dm_not_supported
          const dmRes = yield* call(
            HttpClientRequest.post("/api/v1/comment-automations").pipe(
              HttpClientRequest.bodyJsonUnsafe({
                socialAccountId: acc,
                keywords: ["link"],
                dm: { message: "No DMs here" },
              }),
            ),
            auth,
          );
          assert.strictEqual(dmRes.status, 400);
          assert.strictEqual(dmRes.body.code, "dm_not_supported");

          // Instagram-only trigger refused with 400
          const trigRes = yield* call(
            HttpClientRequest.post("/api/v1/comment-automations").pipe(
              HttpClientRequest.bodyJsonUnsafe({
                socialAccountId: acc,
                keywords: ["link"],
                commentReply: { variations: ["Link in bio!"] },
                triggers: ["story_reply"],
              }),
            ),
            auth,
          );
          assert.strictEqual(trigRes.status, 400);
          assert.strictEqual(trigRes.body.code, "invalid_automation_action");

          // Public-reply rule succeeds (201)
          const okRes = yield* call(
            HttpClientRequest.post("/api/v1/comment-automations").pipe(
              HttpClientRequest.bodyJsonUnsafe({
                socialAccountId: acc,
                keywords: ["link"],
                commentReply: { variations: ["Check our link!", "Link in bio!"] },
              }),
            ),
            auth,
          );
          assert.strictEqual(okRes.status, 201);
          assert.deepStrictEqual(okRes.body.triggers, ["comment"]);
        }

        // X remains refused with 400 automation_not_possible
        const xAcc = yield* connectAccount(workspaceId, "x", "x-pub-auto", ownerHeaders);
        const xRes = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: xAcc,
              keywords: ["link"],
              commentReply: { variations: ["Reply on X"] },
            }),
          ),
          auth,
        );
        assert.strictEqual(xRes.status, 400);
        assert.strictEqual(xRes.body.code, "automation_not_possible");
      }).pipe(Effect.scoped, Effect.provide(served())),
    60_000,
  );
});
