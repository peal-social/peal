import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { MatchIndex } from "peal-domain-inbox/Automation/MatchIndex";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { servePeal } from "../src/Http.ts";
import { AccountDirectory } from "../src/Inbox/AccountDirectory.ts";
import { FakeInbox, plantComments, plantConversation } from "../src/Inbox/FakeInbox.ts";
import { receiveMetaEvents } from "../src/Inbox/PlatformEvents.ts";
import { sweepMessages } from "../src/Inbox/Sweeps.ts";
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
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

describe("Meta webhook trigger routing (comments, live_comments, story_reply, story_mention)", () => {
  it.live(
    "routes live_comments, story_reply, and story_mention webhooks end-to-end with zero-PII discipline and idempotency",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-meta-triggers");
        const owner = yield* openWorkspace(workspaceId);
        const ownerHeaders = browser(owner, workspaceId);
        const auth = yield* keyOf(owner, workspaceId, ["inbox:read", "inbox:reply"]);

        const accounts = yield* SocialAccountsInternalApi.Client;
        const vault = yield* TokenVault;
        const igAccount = SocialAccountId.make("sa-ig-triggers");
        const igPlatformId = "ig-biz-triggers-1";
        const savedGen = yield* vault.save(
          igAccount,
          "instagram",
          {
            accessToken: "synthetic-token-ig-triggers",
            refreshToken: null,
            account: { id: igPlatformId, server: null },
            lifetime: { _tag: "Lasting" },
          },
          "signIn",
        );
        yield* accounts
          .ConnectAccount(
            {
              accountId: igAccount,
              workspaceId,
              platform: "instagram",
              login: null,
              claim: yield* claimOf(workspaceId, "instagram", igPlatformId),
              platformAccountId: igPlatformId,
              handle: "@ig_triggers",
              displayName: "IG Triggers",
              avatarUrl: null,
              scopes: [],
              lifetime: { _tag: "Lasting" },
              generation: Generation.make(savedGen),
            },
            { headers: ownerHeaders, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        yield* eventually(
          accounts.Access.get(igAccount, { atLeast: [] }).pipe(Effect.orDie),
          (access) => access?._tag === "Connected",
        );

        const directory = yield* AccountDirectory;
        yield* directory.remember("instagram", igPlatformId, igAccount);

        const inbox = yield* InboxApi.Client;
        yield* inbox
          .TurnOnMessages(
            { socialAccountId: igAccount, workspaceId },
            { headers: ownerHeaders, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // 1. Create a live_comment automation and a story_reply + story_mention automation.
        const liveRule = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: igAccount,
              keywords: ["drop"],
              triggers: ["live_comment"],
              dm: { message: "Live drop link for {{first_name}}!" },
            }),
          ),
          auth,
        );
        assert.strictEqual(liveRule.status, 201);
        assert.deepStrictEqual(liveRule.body.triggers, ["live_comment"]);

        const storyRule = yield* call(
          HttpClientRequest.post("/api/v1/comment-automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: igAccount,
              keywords: [],
              triggers: ["story_reply", "story_mention"],
              dm: { message: "Thanks {{first_name}} for the story love!" },
              repeatPolicy: { type: "always" },
            }),
          ),
          auth,
        );
        assert.strictEqual(storyRule.status, 201);

        // 2. Plant a live video comment & deliver a signed Meta `live_comments` webhook twice (idempotency!).
        const fake = yield* FakeInbox;
        const startedAt = yield* DateTime.now;
        const afterStart = DateTime.add(startedAt, { seconds: 2 });
        yield* fake.change(
          plantComments("ig-live-video-77", [
            {
              platformCommentId: "ig-lc-1",
              parentId: null,
              author: { platformId: "u-live-1", handle: "@zoe", displayName: "Zoe Park" },
              fromSocialAccount: false,
              text: "drop please!",
              permalink: null,
              writtenAt: afterStart,
            },
          ]),
        );

        const liveWebhookBody = JSON.stringify({
          object: "instagram",
          entry: [
            {
              id: igPlatformId,
              time: Math.floor(DateTime.toEpochMillis(afterStart) / 1000),
              changes: [
                {
                  field: "live_comments",
                  value: {
                    id: "ig-lc-1",
                    text: "SHOULD NEVER BE READ FROM WEBHOOK",
                    media: { id: "ig-live-video-77", media_product_type: "LIVE" },
                  },
                },
              ],
            },
          ],
        });

        const now = DateTime.add(afterStart, { seconds: 3 });
        const firstDelivery = yield* receiveMetaEvents(liveWebhookBody, now);
        assert.strictEqual(firstDelivery, 1);
        // Redeliver same webhook -> idempotent (never DMs twice).
        const redelivery = yield* receiveMetaEvents(liveWebhookBody, now);
        assert.strictEqual(redelivery, 1);

        const liveSent = yield* eventually(fake.state, (st) =>
          st.sent.some((s) => s.kind === "private" && s.text === "Live drop link for Zoe!"),
        );
        assert.strictEqual(
          liveSent.sent.filter((s) => s.kind === "private" && s.text === "Live drop link for Zoe!")
            .length,
          1,
        );

        // 3. Deliver Meta `story_reply` and `story_mention` messaging webhooks -> verify hints recorded + DM sent!
        const storyWebhookBody = JSON.stringify({
          object: "instagram",
          entry: [
            {
              id: igPlatformId,
              time: DateTime.toEpochMillis(now),
              messaging: [
                {
                  message: {
                    mid: "mid-sr-1",
                    reply_to: { story: { id: "story-1", url: "https://example.com/story" } },
                  },
                },
                {
                  message: {
                    mid: "mid-sm-1",
                    attachments: [{ type: "story_mention" }],
                  },
                },
              ],
            },
          ],
        });
        yield* receiveMetaEvents(storyWebhookBody, now);

        const matchIndex = yield* MatchIndex;
        const replyTrigger = yield* matchIndex.messageTrigger(igAccount, "mid-sr-1");
        assert.strictEqual(replyTrigger, "story_reply");
        const mentionTrigger = yield* matchIndex.messageTrigger(igAccount, "mid-sm-1");
        assert.strictEqual(mentionTrigger, "story_mention");

        // Plant the conversation with the story reply message and run sweepMessages!
        yield* fake.change(
          plantConversation({
            platformConversationId: "ig-conv-story-1",
            participants: [{ platformId: "u-story-1", handle: "@liam", displayName: "Liam Vance" }],
            request: false,
            revision: "rev-story-1",
            complete: true,
            messages: [
              {
                platformMessageId: "mid-sr-1",
                fromSocialAccount: false,
                senderId: "u-story-1",
                text: "Love this story!",
                sentAt: DateTime.add(now, { seconds: 1 }),
                files: 0,
              },
            ],
            deleted: [],
          }),
        );
        yield* sweepMessages(DateTime.add(now, { seconds: 10 }));

        yield* eventually(fake.state, (st) =>
          st.sent.some((s) => s.kind === "message" && s.text === "Thanks Liam for the story love!"),
        );

        // 4. Existing followed thread: a Meta `comments` webhook nudges the thread and reads it via runner's Gate.readThread.
        const existingThreadId = ThreadId.make("tgt-ig-existing-webhook");
        const existingMediaId = "ig-existing-media-99";
        const inboxInternal = yield* InboxInternalApi.Client;
        yield* inboxInternal
          .FollowThread(
            {
              threadId: existingThreadId,
              workspaceId,
              socialAccountId: igAccount,
              postId: null,
              platformPostId: existingMediaId,
              platform: "instagram",
              publishedAt: now,
            },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        yield* inboxInternal
          .RecordRead(
            {
              threadId: existingThreadId,
              result: { _tag: "Read", complete: true, seen: [], refreshBy: null },
            },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const commentAt = DateTime.add(now, { seconds: 15 });
        yield* fake.change(
          plantComments(existingMediaId, [
            {
              platformCommentId: "ig-ex-c1",
              parentId: null,
              author: { platformId: "u-ex-1", handle: "@maya", displayName: "Maya" },
              fromSocialAccount: false,
              text: "Instant webhook comment!",
              permalink: null,
              writtenAt: commentAt,
            },
          ]),
        );
        const existingCommentWebhook = JSON.stringify({
          object: "instagram",
          entry: [
            {
              id: igPlatformId,
              time: Math.floor(DateTime.toEpochMillis(commentAt) / 1000),
              changes: [
                {
                  field: "comments",
                  value: {
                    id: "ig-ex-c1",
                    media: { id: existingMediaId, media_product_type: "FEED" },
                  },
                },
              ],
            },
          ],
        });
        const commentDelivery = yield* receiveMetaEvents(existingCommentWebhook, commentAt);
        assert.strictEqual(commentDelivery, 1);
        const commentStore = yield* CommentStore;
        yield* eventually(
          commentStore.facts([CommentId.make(`${existingThreadId}/ig-ex-c1`)]),
          (rows) => rows.some((row) => row.text === "Instant webhook comment!"),
        );
      }).pipe(Effect.scoped, Effect.provide(served())),
    60_000,
  );
});
