import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ReplyTooLong } from "peal-domain-inbox/Comment/ReplyTooLong.rejection";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type { ConversationRow, MessageRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import { WindowClosed } from "peal-domain-inbox/Conversation/SendMessage.command";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { App } from "../src/App.ts";
import {
  makeAuthCommandsLayer,
  OfflineAuthCommandsLayer,
  VerifySessionCommand,
} from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import {
  makeMemoryIdbBackend,
  resetPurgeBarrierForTests,
  type IdbBackend,
} from "../src/sync/idb-kvs.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const testUser = {
  id: "user-inbox-test",
  email: "community@example.com",
  name: "Casey Community",
  image: null,
  impersonatedBy: null,
} as const;

const wsId = Schema.decodeSync(WorkspaceId)("ws-north");
const wsTwoId = Schema.decodeSync(WorkspaceId)("ws-south");
const accIg = Schema.decodeSync(SocialAccountId)("acc-ig");
const accYt = Schema.decodeSync(SocialAccountId)("acc-yt");
const accGbp = Schema.decodeSync(SocialAccountId)("acc-gbp");
const threadIg = Schema.decodeSync(ThreadId)("thr-ig-1");
const threadYt = Schema.decodeSync(ThreadId)("thr-yt-1");
const commentIg = Schema.decodeSync(CommentId)("cmt-ig-1");
const commentYt = Schema.decodeSync(CommentId)("cmt-yt-1");
const convIg = Schema.decodeSync(ConversationId)("conv-ig-1");
const reviewGbp = Schema.decodeSync(ReviewId)("rev-gbp-1");
const postId1 = Schema.decodeSync(PostId)("post-alpha-1");

const northWorkspace: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("north-studio"),
  role: "owner",
  twoStepRequired: false,
};

const southWorkspace: Belonging = {
  workspaceId: wsTwoId,
  name: "South Brand",
  slug: Schema.decodeSync(Slug)("south-brand"),
  role: "owner",
  twoStepRequired: false,
};

const sampleRoster: Readonly<Record<string, RosterEntry>> = {
  [accIg]: {
    platform: "instagram",
    login: "instagramLogin",
    handle: "northstudio",
    displayName: "North Instagram",
    avatarUrl: null,
    label: "North Instagram",
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: DateTime.makeUnsafe("2026-01-10T10:00:00Z"),
  },
  [accYt]: {
    platform: "youtube",
    login: null,
    handle: "northvideo",
    displayName: "North YouTube",
    avatarUrl: null,
    label: "North YouTube",
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: DateTime.makeUnsafe("2026-01-10T10:00:00Z"),
  },
  [accGbp]: {
    platform: "googleBusiness",
    login: null,
    handle: "north-hq",
    displayName: "North HQ",
    avatarUrl: null,
    label: "North HQ",
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: DateTime.makeUnsafe("2026-01-10T10:00:00Z"),
  },
};

const makeSignedInAuth = (backend?: IdbBackend) =>
  Layer.merge(
    backend === undefined ? OfflineAuthCommandsLayer : makeAuthCommandsLayer({ backend }),
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({ _tag: "Authenticated" as const, user: testUser }),
    ),
  );

describe("peal-web InboxScreen (Comments, Messages, Reviews, & Zero-IDB Privacy)", () => {
  it.effect(
    "handles comment replies (preserving draft on rejection, clearing on success), archive/open, platform-gated moderation, and safe permalinks",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-06-15T10:00:00Z");

        const threads: ReadonlyArray<ThreadRow> = [
          {
            threadId: threadIg,
            socialAccountId: accIg,
            platform: "instagram",
            postId: postId1,
            platformPostId: "ig-post-1",
            isAd: false,
            adId: null,
            publishedAt: when,
            status: "reading",
            comments: 1,
            openComments: 1,
            unanswered: 1,
            lastCommentAt: when,
          },
          {
            threadId: threadYt,
            socialAccountId: accYt,
            platform: "youtube",
            postId: null,
            platformPostId: "yt-video-9",
            isAd: false,
            adId: null,
            publishedAt: DateTime.makeUnsafe("2026-06-14T10:00:00Z"),
            status: "reading",
            comments: 1,
            openComments: 1,
            unanswered: 1,
            lastCommentAt: DateTime.makeUnsafe("2026-06-14T11:00:00Z"),
          },
        ];

        const commentsByThread: Record<string, Array<CommentRow>> = {
          [threadIg]: [
            {
              commentId: commentIg,
              platformCommentId: "p-ig-1",
              parentId: null,
              author: { platformId: "u-alex", handle: "alex", displayName: "Alex Mercer" },
              fromSocialAccount: false,
              text: "When does the studio kit ship?",
              permalink: "https://example.com/p/ig-1",
              writtenAt: when,
              shown: true,
              expired: false,
              answered: false,
              archived: false,
            },
          ],
          [threadYt]: [
            {
              commentId: commentYt,
              platformCommentId: "p-yt-1",
              parentId: null,
              author: { platformId: "u-sam", handle: "sam", displayName: "Sam Video" },
              fromSocialAccount: false,
              text: "Awesome walkthrough!",
              // Unsafe scheme must NOT render an anchor link
              permalink: "javascript:alert(1)",
              writtenAt: when,
              shown: true,
              expired: false,
              answered: false,
              archived: false,
            },
          ],
        };

        let replyAttempt = 0;
        const sentReplies: Array<{ readonly commentId: string; readonly text: string }> = [];
        const moderated: Array<{ readonly commentId: string; readonly action: string }> = [];
        const archiveGate = yield* Deferred.make<void>();
        let archivedCount = 0;

        const mockInboxClient = {
          Threads: () => Effect.succeed({ entries: threads, cursor: null }),
          Comments: (input: { readonly threadId: string }) =>
            Effect.succeed({ entries: commentsByThread[input.threadId] ?? [], cursor: null }),
          Conversations: () => Effect.succeed({ entries: [], cursor: null }),
          Messages: () => Effect.succeed({ entries: [], cursor: null }),
          UnreadCount: () => Effect.succeed({ total: 0, bySocialAccount: [] }),
          Reviews: () => Effect.succeed({ entries: [], cursor: null }),
          ReplyToComment: (input: { readonly commentId: string; readonly text: string }) => {
            replyAttempt += 1;
            if (replyAttempt === 1) {
              return Effect.fail(ReplyTooLong.make({ length: 250, maximum: 200 }));
            }
            sentReplies.push(input);
            commentsByThread[threadIg] = commentsByThread[threadIg]!.map((c) =>
              c.commentId === input.commentId ? { ...c, answered: true } : c,
            );
            return Effect.succeed({
              commandId: "cmd-reply-cmt",
              reply: { replyId: Schema.decodeSync(ReplyId)("rep-1") },
              receipt: { stream: `Comment/${input.commentId}`, version: 1 },
              commits: [{ stream: `Comment/${input.commentId}`, version: 1 }],
            });
          },
          ArchiveComment: (input: { readonly commentId: string }) =>
            Deferred.await(archiveGate).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  archivedCount += 1;
                  commentsByThread[threadIg] = commentsByThread[threadIg]!.map((c) =>
                    c.commentId === input.commentId ? { ...c, archived: true } : c,
                  );
                }),
              ),
              Effect.as({
                commandId: "cmd-arch",
                reply: undefined,
                receipt: { stream: `Comment/${input.commentId}`, version: 2 },
                commits: [{ stream: `Comment/${input.commentId}`, version: 2 }],
              }),
            ),
          ModerateComment: (input: { readonly commentId: string; readonly action: string }) =>
            Effect.sync(() => {
              moderated.push(input);
              return {
                commandId: "cmd-mod",
                reply: undefined,
                receipt: { stream: `Comment/${input.commentId}`, version: 3 },
                commits: [{ stream: `Comment/${input.commentId}`, version: 3 }],
              };
            }),
        };

        const mockSocialClient = {
          Roster: {
            snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
            watch: () => Stream.never,
          },
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Unknown" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const mockAccessClient = {
          Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
          BySlug: () => Effect.succeed(northWorkspace),
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/inbox" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            socialAccountsClient: mockSocialClient,
            inboxClient: mockInboxClient,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Open Instagram thread inspector
          yield* play.expect(Locator.text("Post POST-ALP")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: /Post POST-ALP/u }));
          yield* play.expect(Locator.text("When does the studio kit ship?")).toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("link", { name: "View on platform" }))
            .toHaveAttribute("href", "https://example.com/p/ig-1");

          // Instagram supports BOTH Hide and Delete (two-step confirm!)
          yield* play.expect(HtmlLocator.role("button", { name: "Hide" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
          expect(moderated).toEqual([{ commentId: commentIg, action: "delete" }]);

          // First reply attempt fails with ReplyTooLong -> error shown AND draft preserved!
          yield* play.click(HtmlLocator.role("button", { name: "Reply" }));
          const replyBox = HtmlLocator.role("textbox", { name: "Write a public reply…" });
          yield* play.type(replyBox, "Ships next Tuesday!");
          yield* play.click(HtmlLocator.role("button", { name: "Send reply" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Your reply exceeds this platform's character limit.");
          yield* play.expect(replyBox).toHaveValue("Ships next Tuesday!");

          // Second reply attempt succeeds -> reply sent and draft form closes!
          yield* play.click(HtmlLocator.role("button", { name: "Send reply" }));
          yield* play.expect(replyBox).toHaveCount(0);
          expect(sentReplies).toEqual([{ commentId: commentIg, text: "Ships next Tuesday!" }]);

          // Parent-owned ArchiveComment completes even while in flight
          yield* play.click(HtmlLocator.role("button", { name: "Archive" }));
          yield* Deferred.succeed(archiveGate, undefined);
          yield* play.expect(HtmlLocator.role("button", { name: "Reopen" })).toHaveCount(1);
          expect(archivedCount).toBe(1);

          // Switch to YouTube thread -> unsafe javascript: permalink is stripped and Delete is hidden (YouTube supports hide only for others' comments)
          yield* play.click(HtmlLocator.role("button", { name: /Post YT-VIDEO/u }));
          yield* play.expect(Locator.text("Awesome walkthrough!")).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("link", { name: "View on platform" })).toHaveCount(0);
          yield* play.expect(HtmlLocator.role("button", { name: "Hide" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: "Delete" })).toHaveCount(0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "handles Messages & Reviews tabs, preserves DM draft on WindowClosed, and NEVER writes third-party Inbox data to IndexedDB",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        const backend = makeMemoryIdbBackend();
        const when = DateTime.makeUnsafe("2026-06-15T10:00:00Z");

        let conversation: ConversationRow = {
          conversationId: convIg,
          socialAccountId: accIg,
          platform: "instagram",
          participants: [{ platformId: "u-maya", handle: "maya", displayName: "Maya Lin" }],
          status: "active",
          request: true,
          lastMessageAt: when,
          lastFromOthersAt: when,
          readAt: null,
          unread: true,
        };

        let messages: ReadonlyArray<MessageRow> = [
          {
            platformMessageId: "m-2",
            fromSocialAccount: false,
            senderId: "u-maya",
            text: "Second message: private-secret-dm-payload",
            sentAt: DateTime.makeUnsafe("2026-06-15T10:05:00Z"),
            files: 0,
          },
          {
            platformMessageId: "m-1",
            fromSocialAccount: false,
            senderId: "u-maya",
            text: "First message hello",
            sentAt: DateTime.makeUnsafe("2026-06-15T10:00:00Z"),
            files: 1,
          },
        ];

        let review: ReviewRow = {
          reviewId: reviewGbp,
          socialAccountId: accGbp,
          platform: "googleBusiness",
          reviewer: "Jordan Customer",
          stars: 5,
          recommendationType: null,
          text: "private-review-text-never-persisted",
          photos: 2,
          updatedAt: when,
          locationReply: "Thank you Jordan!",
          replies: [],
          archived: false,
          withdrawal: null,
          waiting: false,
        };

        let sendAttempt = 0;
        let accepted = false;
        let markedRead = false;
        let withdrewReview = false;
        const reviewReplies: Array<string> = [];

        const mockInboxClient = {
          Threads: () => Effect.succeed({ entries: [], cursor: null }),
          Comments: () => Effect.succeed({ entries: [], cursor: null }),
          Conversations: () => Effect.succeed({ entries: [conversation], cursor: null }),
          Messages: () => Effect.succeed({ entries: messages, cursor: null }),
          UnreadCount: () =>
            Effect.succeed({
              total: conversation.unread ? 1 : 0,
              bySocialAccount: [],
            }),
          Reviews: () => Effect.succeed({ entries: [review], cursor: null }),
          MarkConversationRead: () =>
            Effect.sync(() => {
              markedRead = true;
              conversation = { ...conversation, unread: false, readAt: when };
              return {
                commandId: "cmd-read",
                reply: undefined,
                receipt: { stream: `Conversation/${convIg}`, version: 1 },
                commits: [{ stream: `Conversation/${convIg}`, version: 1 }],
              };
            }),
          AcceptConversation: () =>
            Effect.sync(() => {
              accepted = true;
              conversation = { ...conversation, request: false };
              return {
                commandId: "cmd-accept",
                reply: undefined,
                receipt: { stream: `Conversation/${convIg}`, version: 2 },
                commits: [{ stream: `Conversation/${convIg}`, version: 2 }],
              };
            }),
          SendMessage: (input: { readonly text: string }) => {
            sendAttempt += 1;
            if (sendAttempt === 1) {
              return Effect.fail(WindowClosed.make({ closedAt: when }));
            }
            messages = [
              {
                platformMessageId: "m-3",
                fromSocialAccount: true,
                senderId: null,
                text: input.text,
                sentAt: DateTime.makeUnsafe("2026-06-15T10:10:00Z"),
                files: 0,
              },
              ...messages,
            ];
            return Effect.succeed({
              commandId: "cmd-send",
              reply: { messageId: Schema.decodeSync(MessageId)("msg-out-1") },
              receipt: { stream: `Conversation/${convIg}`, version: 3 },
              commits: [{ stream: `Conversation/${convIg}`, version: 3 }],
            });
          },
          ReplyToReview: (input: { readonly text: string }) =>
            Effect.sync(() => {
              reviewReplies.push(input.text);
              review = { ...review, locationReply: input.text };
              return {
                commandId: "cmd-rev-reply",
                reply: { replyId: Schema.decodeSync(ReplyId)("rev-rep-1") },
                receipt: { stream: `Review/${reviewGbp}`, version: 1 },
                commits: [{ stream: `Review/${reviewGbp}`, version: 1 }],
              };
            }),
          WithdrawReviewReply: () =>
            Effect.sync(() => {
              withdrewReview = true;
              review = { ...review, locationReply: null };
              return {
                commandId: "cmd-withdraw",
                reply: undefined,
                receipt: { stream: `Review/${reviewGbp}`, version: 2 },
                commits: [{ stream: `Review/${reviewGbp}`, version: 2 }],
              };
            }),
        };

        const mockSocialClient = {
          Roster: {
            snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
            watch: () => Stream.never,
          },
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Unknown" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const mockAccessClient = {
          Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
          BySlug: () => Effect.succeed(northWorkspace),
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/inbox?view=messages" }),
          makeSignedInAuth(backend),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            socialAccountsClient: mockSocialClient,
            inboxClient: mockInboxClient,
            backend,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Messages tab shows unread count in tab label and Maya Lin conversation
          yield* play.expect(HtmlLocator.role("button", { name: "Messages (1)" })).toHaveCount(1);
          yield* play.expect(Locator.text("Maya Lin")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: /Maya Lin/u }));
          yield* play
            .expect(Locator.text("Second message: private-secret-dm-payload"))
            .toHaveCount(1);
          yield* play.expect(Locator.text("1 attachment")).toHaveCount(1);

          // Mark read & Accept request -> invalidates UnreadCount and clears "(1)"
          yield* play.click(HtmlLocator.role("button", { name: "Mark read" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Mark read" })).toHaveCount(0);
          yield* play.expect(HtmlLocator.role("button", { name: "Messages" })).toHaveCount(1);
          expect(markedRead).toBe(true);

          yield* play.click(HtmlLocator.role("button", { name: "Accept request" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Accept request" })).toHaveCount(0);
          expect(accepted).toBe(true);

          // First DM send rejects with WindowClosed -> draft stays intact!
          const dmBox = HtmlLocator.role("textbox", { name: "Write a message…" });
          yield* play.type(dmBox, "Thanks for reaching out!");
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("The platform's reply window has closed for this conversation.");
          yield* play.expect(dmBox).toHaveValue("Thanks for reaching out!");

          // Second send succeeds -> draft clears and sent message renders!
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          yield* play.expect(dmBox).toHaveValue("");
          yield* play.expect(Locator.text("Thanks for reaching out!")).toHaveCount(1);

          // Switch to Reviews tab -> inspect review, reply, and two-step withdraw
          yield* play.click(HtmlLocator.role("button", { name: "Reviews" }));
          yield* play.expect(Locator.text("Jordan Customer")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: /Jordan Customer/u }));
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("complementary"),
                Locator.text("private-review-text-never-persisted"),
              ),
            )
            .toHaveCount(2);
          yield* play.expect(Locator.text("2 photos")).toHaveCount(1);

          // Reply to review
          const revBox = HtmlLocator.role("textbox", {
            name: "Write a public reply to this review…",
          });
          yield* play.type(revBox, "Glad you enjoyed it!");
          yield* play.click(HtmlLocator.role("button", { name: "Send reply" }));
          yield* play.expect(revBox).toHaveValue("");
          expect(reviewReplies).toEqual(["Glad you enjoyed it!"]);

          // Two-step withdraw reply
          yield* play.click(HtmlLocator.role("button", { name: "Withdraw reply" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm withdraw" }));
          expect(withdrewReview).toBe(true);
        }).pipe(Effect.provide(layer));

        // CRITICAL PRIVACY AUDIT: inspect EVERY key/value stored in IndexedDB!
        const allEntries = [...backend.entries.entries()];
        const serialized = JSON.stringify(allEntries);
        expect(serialized).not.toContain("inbox/");
        expect(serialized).not.toContain("private-secret-dm-payload");
        expect(serialized).not.toContain("private-review-text-never-persisted");
        expect(serialized).not.toContain("Maya Lin");
        expect(serialized).not.toContain("Jordan Customer");
      }),
  );

  it.effect(
    "recovers cleanly on WorkspaceNotFound from Inbox queries and falls back to remaining workspace",
    () =>
      Effect.gen(function* () {
        let workspacesCalls = 0;
        const mockAccessClient = {
          Workspaces: () =>
            Effect.sync(() => {
              workspacesCalls += 1;
              return {
                workspaces:
                  workspacesCalls === 1 ? [northWorkspace, southWorkspace] : [southWorkspace],
              };
            }),
          BySlug: () => Effect.succeed(southWorkspace),
        };

        const mockInboxClient = {
          Threads: () =>
            workspacesCalls === 1
              ? Effect.fail(WorkspaceNotFound.make({}))
              : Effect.succeed({ entries: [], cursor: null }),
          Comments: () => Effect.succeed({ entries: [], cursor: null }),
          Conversations: () => Effect.succeed({ entries: [], cursor: null }),
          Messages: () => Effect.succeed({ entries: [], cursor: null }),
          UnreadCount: () => Effect.succeed({ total: 0, bySocialAccount: [] }),
          Reviews: () => Effect.succeed({ entries: [], cursor: null }),
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/inbox" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            inboxClient: mockInboxClient,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(Locator.attr("href", "/south-brand/inbox")).toHaveCount(3);
        }).pipe(Effect.provide(layer));
      }),
  );
});
