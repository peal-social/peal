import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { servePeal } from "../src/Http.ts";
import { FakeInbox, plantComments } from "../src/Inbox/FakeInbox.ts";
import { sweepComments } from "../src/Inbox/Sweeps.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
  );
};

describe("automated DM and reply send-time template interpolation", () => {
  it.live(
    "renders {{first_name}}, {{name}}, and {{username}} at send time in GateLive without persisting commenter PII in events",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-auto-tpl");
        const owner = yield* openWorkspace(workspaceId);
        const ownerHeaders = browser(owner, workspaceId);
        const accounts = yield* SocialAccountsInternalApi.Client;
        const inboxInternal = yield* InboxInternalApi.Client;
        const inbox = yield* InboxApi.Client;
        const vault = yield* TokenVault;
        const fake = yield* FakeInbox;

        const socialAccountId = SocialAccountId.make("sa-ig-auto-tpl");
        const savedGen = yield* vault.save(
          socialAccountId,
          "instagram",
          {
            accessToken: "synthetic-token-ig-auto-tpl",
            refreshToken: null,
            account: { id: "ig-acct-tpl", server: null },
            lifetime: { _tag: "Lasting" },
          },
          "signIn",
        );
        yield* accounts
          .ConnectAccount(
            {
              accountId: socialAccountId,
              workspaceId,
              platform: "instagram",
              login: null,
              claim: yield* claimOf(workspaceId, "instagram", "ig-acct-tpl"),
              platformAccountId: "ig-acct-tpl",
              handle: "@peal_synthetic",
              displayName: "Peal Synthetic",
              avatarUrl: null,
              scopes: [],
              lifetime: { _tag: "Lasting" },
              generation: Generation.make(savedGen),
            },
            { headers: ownerHeaders, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const postId = PostId.make("post-ig-auto-tpl");
        const threadId = ThreadId.make("thread-ig-auto-tpl");
        const now = yield* DateTime.now;
        yield* inboxInternal
          .FollowThread(
            {
              threadId,
              workspaceId,
              socialAccountId,
              postId,
              platformPostId: "ig-media-tpl-1",
              platform: "instagram",
              publishedAt: DateTime.subtract(now, { minutes: 10 }),
            },
            { commandId: `follow:${threadId}`, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        yield* inbox
          .TurnOnMessages(
            { socialAccountId, workspaceId },
            { headers: ownerHeaders, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const automationId = AutomationId.make("auto-tpl-1");
        const dmTemplate = "Hey {{first_name}} ({{name}} / @{{username}}), here is your guide!";
        const replyTemplate = "Sent it to your DMs {{first_name}}!";

        yield* inbox
          .StartAutomation(
            {
              automationId,
              workspaceId,
              scope: { _tag: "Post", postId },
              keywords: ["guide"],
              dm: { message: dmTemplate },
              commentReply: { variations: [replyTemplate] },
              publicReplyPolicy: "after_dm",
              matchMode: "word",
            },
            { headers: ownerHeaders, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // Plant a comment written AFTER the automation started.
        const startedAt = yield* DateTime.now;
        const afterStart = DateTime.add(startedAt, { seconds: 2 });
        yield* fake.change(
          plantComments("ig-media-tpl-1", [
            {
              platformCommentId: "ig-cmt-1",
              parentId: null,
              author: {
                platformId: "ig-commenter-9",
                handle: "@camille_r",
                displayName: "Camille Rivera",
              },
              fromSocialAccount: false,
              text: "Please send the GUIDE!",
              permalink: null,
              writtenAt: afterStart,
            },
          ]),
        );

        yield* sweepComments(DateTime.add(afterStart, { seconds: 5 }));

        const sent = yield* eventually(
          Effect.map(fake.state, (state) => state.sent),
          (items) =>
            items.some((each) => each.kind === "private") &&
            items.some((each) => each.kind === "reply"),
        );

        const dmSent = sent.find((each) => each.kind === "private");
        const replySent = sent.find((each) => each.kind === "reply");
        assert.strictEqual(
          dmSent?.text,
          "Hey Camille (Camille Rivera / @camille_r), here is your guide!",
        );
        assert.strictEqual(replySent?.text, "Sent it to your DMs Camille!");

        // Verify zero commenter PII is stored in event history / views.
        const commentId = CommentId.make(`${threadId}/ig-cmt-1`);
        const privateView = yield* inbox.PrivateReplies.get(commentId, {
          headers: ownerHeaders,
          atLeast: [],
        }).pipe(Effect.orDie);
        const handlingView = yield* inbox.Handling.get(commentId, {
          headers: ownerHeaders,
          atLeast: [],
        }).pipe(Effect.orDie);

        assert.strictEqual(privateView?._tag, "Known");
        if (privateView?._tag === "Known") {
          assert.strictEqual(privateView.replies[0]?.text, dmTemplate);
          assert.ok(!privateView.replies[0]?.text.includes("Camille"));
        }
        assert.strictEqual(handlingView?._tag, "Known");
        if (handlingView?._tag === "Known") {
          assert.strictEqual(handlingView.replies[0]?.text, replyTemplate);
          assert.ok(!handlingView.replies[0]?.text.includes("Camille"));
        }
      }).pipe(Effect.scoped, Effect.provide(served())),
    60_000,
  );
});
