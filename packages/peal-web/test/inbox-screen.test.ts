import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay, TestMediaQueries } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { ThreadNotFound } from "peal-domain-inbox/Comment/Comments.query";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ReplyTooLong } from "peal-domain-inbox/Comment/ReplyTooLong.rejection";
import { ConsentNeeded } from "peal-domain-inbox/Conversation/ConsentNeeded.rejection";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type { Conversations as ConversationsQuery } from "peal-domain-inbox/Conversation/Conversations.query";
import type { ConversationRow, MessageRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import { WindowClosed } from "peal-domain-inbox/Conversation/SendMessage.command";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { SecondStepRequired } from "peal-domain-shared/SecondStepRequired.rejection";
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

const sampleRoster = {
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
} satisfies Readonly<Record<string, RosterEntry>>;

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

        const commentsByThread = new Map<string, Array<CommentRow>>([
          [
            threadIg,
            [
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
          ],
          [
            threadYt,
            [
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
          ],
        ]);

        let replyAttempt = 0;
        const sentReplies: Array<{ readonly commentId: string; readonly text: string }> = [];
        const moderated: Array<{ readonly commentId: string; readonly action: string }> = [];
        const archiveGate = yield* Deferred.make<void>();
        let archivedCount = 0;

        const mockInboxClient = {
          Threads: () => Effect.succeed({ entries: threads, cursor: null }),
          Comments: (input: { readonly threadId: string }) =>
            Effect.succeed({ entries: commentsByThread.get(input.threadId) ?? [], cursor: null }),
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
            const igComments = commentsByThread.get(threadIg) ?? [];
            commentsByThread.set(
              threadIg,
              igComments.map((c) =>
                c.commentId === input.commentId ? { ...c, answered: true } : c,
              ),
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
                  const igComments = commentsByThread.get(threadIg) ?? [];
                  commentsByThread.set(
                    threadIg,
                    igComments.map((c) =>
                      c.commentId === input.commentId ? { ...c, archived: true } : c,
                    ),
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
          yield* play.expect(Locator.attr("href", "/south-brand/inbox")).toHaveCount(2);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "renders single No grouping option, supports Filter + j/k/o/Escape + reply typing isolation, and handles expired, removed, and own YouTube comments",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-06-15T10:00:00Z");
        const cmtExpired = Schema.decodeSync(CommentId)("cmt-yt-expired");
        const cmtRemoved = Schema.decodeSync(CommentId)("cmt-yt-removed");
        const cmtOwn = Schema.decodeSync(CommentId)("cmt-yt-own");
        const cmtOpen = Schema.decodeSync(CommentId)("cmt-yt-open");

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
            comments: 4,
            openComments: 1,
            unanswered: 1,
            lastCommentAt: DateTime.makeUnsafe("2026-06-14T11:00:00Z"),
          },
        ];

        const ytComments: ReadonlyArray<CommentRow> = [
          {
            commentId: cmtExpired,
            platformCommentId: "p-exp",
            parentId: null,
            author: { platformId: "u-exp", handle: "old", displayName: "Old Commenter" },
            fromSocialAccount: false,
            text: "",
            permalink: null,
            writtenAt: when,
            shown: true,
            expired: true,
            answered: false,
            archived: false,
          },
          {
            commentId: cmtRemoved,
            platformCommentId: "p-rem",
            parentId: null,
            author: { platformId: "u-rem", handle: "rem", displayName: "Removed User" },
            fromSocialAccount: false,
            text: "",
            permalink: null,
            writtenAt: when,
            shown: false,
            expired: false,
            answered: false,
            archived: false,
          },
          {
            commentId: cmtOwn,
            platformCommentId: "p-own",
            parentId: null,
            author: null,
            fromSocialAccount: true,
            text: "Pinned channel update",
            permalink: null,
            writtenAt: when,
            shown: true,
            expired: false,
            answered: true,
            archived: false,
          },
          {
            commentId: cmtOpen,
            platformCommentId: "p-open",
            parentId: null,
            author: { platformId: "u-open", handle: "viewer", displayName: "Viewer One" },
            fromSocialAccount: false,
            text: "Great video!",
            permalink: null,
            writtenAt: when,
            shown: true,
            expired: false,
            answered: false,
            archived: false,
          },
        ];

        const moderated: Array<{ readonly commentId: string; readonly action: string }> = [];

        const mockInboxClient = {
          Threads: () => Effect.succeed({ entries: threads, cursor: null }),
          Comments: (input: { readonly threadId: string }) =>
            Effect.succeed({
              entries: input.threadId === threadYt ? ytComments : [],
              cursor: null,
            }),
          Conversations: () => Effect.succeed({ entries: [], cursor: null }),
          Messages: () => Effect.succeed({ entries: [], cursor: null }),
          UnreadCount: () => Effect.succeed({ total: 0, bySocialAccount: [] }),
          Reviews: () => Effect.succeed({ entries: [], cursor: null }),
          ModerateComment: (input: { readonly commentId: string; readonly action: string }) =>
            Effect.sync(() => {
              moderated.push(input);
              return {
                commandId: "cmd-mod-own",
                reply: undefined,
                receipt: { stream: `Comment/${input.commentId}`, version: 1 },
                commits: [{ stream: `Comment/${input.commentId}`, version: 1 }],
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

          // Display -> Grouping must have strictly ONE "No grouping" option
          yield* play.click(HtmlLocator.role("button", { name: "Display" }));
          yield* play.click(Locator.attr("aria-label", "Grouping"));
          yield* play.expect(HtmlLocator.role("option", { name: "No grouping" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("option", { name: "No grouping" }));
          yield* play.click(HtmlLocator.role("button", { name: "Display" }));

          // Press `j` twice (first selects row 0, second steps to row 1 = YouTube), `k` then `j`, then `o` to open inspector
          yield* play.press("j");
          yield* play.press("j");
          yield* play.press("k");
          yield* play.press("j");
          yield* play.press("o");
          const inspector = HtmlLocator.role("complementary");
          yield* play.expect(inspector).toHaveCount(1);

          // Expired & removed comments show fallback notices; own YouTube comment exposes Delete (deleteOwn)
          yield* play
            .expect(Locator.text("Comment text expired under platform retention limits."))
            .toHaveCount(1);
          yield* play
            .expect(Locator.text("This comment is no longer shown on the platform."))
            .toHaveCount(1);
          yield* play.expect(Locator.text("Pinned channel update")).toHaveCount(1);
          // Exactly 1 Delete button (for own YouTube comment; other's comment has Hide only)
          yield* play.expect(HtmlLocator.role("button", { name: "Delete" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
          expect(moderated).toEqual([{ commentId: cmtOwn, action: "delete" }]);

          // Open reply textarea on regular comment -> aria-expanded="true" and typing j/k/o/f does NOT fire shortcuts
          const replyToggle = HtmlLocator.role("button", { name: "Reply" });
          yield* play.expect(replyToggle).toHaveAttribute("aria-expanded", "false");
          yield* play.click(replyToggle);
          yield* play.expect(replyToggle).toHaveAttribute("aria-expanded", "true");
          const replyBox = HtmlLocator.role("textbox", { name: "Write a public reply…" });
          yield* play.type(replyBox, "jko f reply text");
          yield* play.expect(replyBox).toHaveValue("jko f reply text");
          yield* play.expect(HtmlLocator.role("menu")).toHaveCount(0);
          yield* play.expect(inspector).toHaveCount(1);

          // Close reply form, then press Escape to close inspector, then `f` to open Filter popover
          yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
          yield* play.press("Escape");
          yield* play.expect(inspector).toHaveCount(0);
          yield* play.press("f");
          yield* play.expect(Locator.attr("placeholder", "Add filter…")).toHaveCount(1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "isolates concurrent DM reply clears per target, enforces archived lockout, shows Drawer alerts once, and surfaces load-more failure",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-06-15T10:00:00Z");
        const convTwo = Schema.decodeSync(ConversationId)("conv-ig-2");
        const convArch = Schema.decodeSync(ConversationId)("conv-ig-arch");

        const conversations: ReadonlyArray<ConversationRow> = [
          {
            conversationId: convIg,
            socialAccountId: accIg,
            platform: "instagram",
            participants: [{ platformId: "u-maya", handle: "maya", displayName: "Maya Lin" }],
            status: "active",
            request: false,
            lastMessageAt: DateTime.makeUnsafe("2026-06-15T10:05:00Z"),
            lastFromOthersAt: when,
            readAt: when,
            unread: false,
          },
          {
            conversationId: convTwo,
            socialAccountId: accIg,
            platform: "instagram",
            participants: [{ platformId: "u-devon", handle: "devon", displayName: "Devon Park" }],
            status: "active",
            request: false,
            lastMessageAt: DateTime.makeUnsafe("2026-06-15T10:04:00Z"),
            lastFromOthersAt: when,
            readAt: when,
            unread: false,
          },
          {
            conversationId: convArch,
            socialAccountId: accIg,
            platform: "instagram",
            participants: [{ platformId: "u-pat", handle: "pat", displayName: "Pat Archive" }],
            status: "archived",
            request: false,
            lastMessageAt: DateTime.makeUnsafe("2026-06-15T10:00:00Z"),
            lastFromOthersAt: when,
            readAt: when,
            unread: false,
          },
        ];

        const gate1 = yield* Deferred.make<void>();
        const gate2 = yield* Deferred.make<void>();
        let send2Attempt = 0;

        const mockInboxClient = {
          Threads: () => Effect.succeed({ entries: [], cursor: null }),
          Comments: () => Effect.succeed({ entries: [], cursor: null }),
          Conversations: (
            _input: (typeof ConversationsQuery)["~input"],
            options?: { readonly after?: string | undefined },
          ) =>
            options?.after === undefined
              ? Effect.succeed({ entries: conversations, cursor: "next-dm-page" })
              : Effect.fail({ _tag: "PageOutage" as const }),
          Messages: () => Effect.succeed({ entries: [], cursor: null }),
          UnreadCount: () => Effect.succeed({ total: 0, bySocialAccount: [] }),
          Reviews: () => Effect.succeed({ entries: [], cursor: null }),
          SendMessage: (input: { readonly conversationId: string; readonly text: string }) => {
            if (input.conversationId === convIg) {
              return Deferred.await(gate1).pipe(
                Effect.as({
                  commandId: "cmd-dm-1",
                  reply: { messageId: Schema.decodeSync(MessageId)("msg-1") },
                  receipt: { stream: `Conversation/${convIg}`, version: 1 },
                  commits: [{ stream: `Conversation/${convIg}`, version: 1 }],
                }),
              );
            }
            send2Attempt += 1;
            if (send2Attempt === 1) {
              return Deferred.await(gate2).pipe(
                Effect.as({
                  commandId: "cmd-dm-2",
                  reply: { messageId: Schema.decodeSync(MessageId)("msg-2") },
                  receipt: { stream: `Conversation/${convTwo}`, version: 1 },
                  commits: [{ stream: `Conversation/${convTwo}`, version: 1 }],
                }),
              );
            }
            return Effect.fail(WindowClosed.make({ closedAt: when }));
          },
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
          TestMediaQueries.layer,
          Router.memory({ routes: AppRoute, url: "/north-studio/inbox?view=messages" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            socialAccountsClient: mockSocialClient,
            inboxClient: mockInboxClient,
          }),
        );

        yield* Effect.gen(function* () {
          // Drawer mode (`DESKTOP_SPLIT_QUERY` = false)
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. Load more failure alert on Inbox list
          yield* play.click(HtmlLocator.role("button", { name: "Load more conversations" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Unable to load more inbox items. Try again.");

          // 2. Archived conversation hides composer and shows reopen notice
          yield* play.click(HtmlLocator.role("button", { name: /Pat Archive/u }));
          yield* play
            .expect(Locator.text("Reopen this conversation to send a message."))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("textbox", { name: "Write a message…" }))
            .toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: "Close details" }));

          // 3. Concurrent DM replies: conv-1 stays in flight while user switches to conv-2 and sends
          yield* play.click(HtmlLocator.role("button", { name: /Maya Lin/u }));
          yield* play.type(
            HtmlLocator.role("textbox", { name: "Write a message…" }),
            "Reply one to Maya",
          );
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          yield* play.click(HtmlLocator.role("button", { name: "Close details" }));

          yield* play.click(HtmlLocator.role("button", { name: /Devon Park/u }));
          const dmBox = HtmlLocator.role("textbox", { name: "Write a message…" });
          yield* play.type(dmBox, "Reply two to Devon");
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));

          // conv-1 settles FIRST -> must NOT clear or clobber conv-2's pending draft!
          yield* Deferred.succeed(gate1, undefined);
          yield* TestHost.settle;
          yield* play.expect(dmBox).toHaveValue("Reply two to Devon");

          // conv-2 settles -> conv-2's draft clears cleanly via per-target seq!
          yield* Deferred.succeed(gate2, undefined);
          yield* play.expect(dmBox).toHaveValue("");

          // 4. Drawer mutation rejection renders inside the Drawer dialog without duplicating alert
          yield* play.type(dmBox, "Follow-up after window closes");
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          const drawer = HtmlLocator.role("dialog");
          yield* play
            .expect(Locator.inside(drawer, HtmlLocator.role("alert")))
            .toHaveText("The platform's reply window has closed for this conversation.");
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "clears unread navigation state and wipes third-party Inbox rows on ConsentNeeded and MissingPermission",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-06-15T10:00:00Z");
        let revoked = false;

        const conversation: ConversationRow = {
          conversationId: convIg,
          socialAccountId: accIg,
          platform: "instagram",
          participants: [{ platformId: "u-maya", handle: "maya", displayName: "Maya Sensitive" }],
          status: "active",
          request: false,
          lastMessageAt: when,
          lastFromOthersAt: when,
          readAt: null,
          unread: true,
        };

        const mockInboxClient = {
          Threads: () =>
            revoked
              ? Effect.fail(MissingPermission.make({ permission: "inbox.read" }))
              : Effect.succeed({ entries: [], cursor: null }),
          Comments: () => Effect.succeed({ entries: [], cursor: null }),
          Conversations: () =>
            revoked
              ? Effect.fail(ConsentNeeded.make({ clientId: "client-1" }))
              : Effect.succeed({ entries: [conversation], cursor: null }),
          Messages: () => Effect.succeed({ entries: [], cursor: null }),
          UnreadCount: () =>
            revoked
              ? Effect.fail(MissingPermission.make({ permission: "inbox.read" }))
              : Effect.succeed({ total: 2, bySocialAccount: [] }),
          Reviews: () => Effect.succeed({ entries: [], cursor: null }),
          MarkConversationRead: () =>
            Effect.succeed({
              commandId: "cmd-read-revoke",
              reply: undefined,
              receipt: { stream: `Conversation/${convIg}`, version: 1 },
              commits: [{ stream: `Conversation/${convIg}`, version: 1 }],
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

          // Initially unread count is 2 -> tab shows "Messages (2)" and rail/dock announces unread messages
          yield* play.expect(HtmlLocator.role("button", { name: "Messages (2)" })).toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("link", { name: "Inbox, unread messages" }))
            .toHaveCount(2);
          yield* play.click(HtmlLocator.role("button", { name: /Maya Sensitive/u }));
          yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(1);

          // Revoke consent/permission and trigger live invalidation via Mark read -> UnreadCount & Conversations refetch and fail
          revoked = true;
          yield* TestClock.adjust("15 seconds");
          yield* play.click(HtmlLocator.role("button", { name: "Mark read" }));
          // Unread indicator clears once UnreadCount fails with MissingPermission
          yield* play.expect(HtmlLocator.role("button", { name: "Messages" })).toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("link", { name: "Inbox, unread messages" }))
            .toHaveCount(0);

          // Switch to Comments -> MissingPermission shown
          yield* play.click(HtmlLocator.role("button", { name: "Comments" }));
          yield* play
            .expect(Locator.text("You don't have permission to access or reply in this inbox."))
            .toHaveCount(1);

          // Switch back to Messages -> ConsentNeeded shown AND sensitive contact name is wiped!
          yield* play.click(HtmlLocator.role("button", { name: "Messages" }));
          yield* play
            .expect(Locator.text("Workspace consent is required before accessing direct messages."))
            .toHaveCount(1);
          yield* play.expect(Locator.text("Maya Sensitive")).toHaveCount(0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "renders ThreadNotFound without spurious load alert, wipes page-1 PII on loadMore ConsentNeeded, and keeps SecondStepRequired alerts visible on retry",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-06-15T10:00:00Z");
        const threadRow: ThreadRow = {
          threadId: threadIg,
          socialAccountId: accIg,
          platform: "instagram",
          postId: postId1,
          platformPostId: "ig-gone-1",
          isAd: false,
          adId: null,
          publishedAt: when,
          status: "reading",
          comments: 1,
          openComments: 1,
          unanswered: 1,
          lastCommentAt: when,
        };
        const convRow: ConversationRow = {
          conversationId: convIg,
          socialAccountId: accIg,
          platform: "instagram",
          participants: [{ platformId: "u-lm", handle: "lm", displayName: "Maya LoadMore PII" }],
          status: "active",
          request: false,
          lastMessageAt: when,
          lastFromOthersAt: when,
          readAt: null,
          unread: true,
        };

        const mockInboxClient = {
          Threads: () => Effect.succeed({ entries: [threadRow], cursor: null }),
          Comments: () => Effect.fail(ThreadNotFound.make({ threadId: threadIg })),
          Conversations: (
            _input: (typeof ConversationsQuery)["~input"],
            options?: { readonly after?: string | undefined },
          ) =>
            options?.after === undefined
              ? Effect.succeed({ entries: [convRow], cursor: "p2-consent" })
              : Effect.fail(ConsentNeeded.make({ clientId: "client-lm" })),
          Messages: () => Effect.succeed({ entries: [], cursor: null }),
          UnreadCount: () => Effect.succeed({ total: 0, bySocialAccount: [] }),
          Reviews: () => Effect.fail(SecondStepRequired.make({})),
          MarkConversationRead: () => Effect.fail(SecondStepRequired.make({})),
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

          // 1. ThreadNotFound shows "no longer available" with ZERO spurious role="alert"
          yield* play.click(HtmlLocator.role("button", { name: /Post POST-ALP/u }));
          yield* play
            .expect(Locator.text("This comment thread is no longer available."))
            .toHaveCount(1);
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);

          // 2. Messages page 1 loads, user opens inspector, retries a SecondStepRequired mutation (banner stays visible),
          //    then page-2 loadMore fails with ConsentNeeded -> PII wiped!
          yield* play.click(HtmlLocator.role("button", { name: "Messages" }));
          yield* play.click(HtmlLocator.role("button", { name: /Maya LoadMore PII/u }));
          yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Mark read" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Additional verification is required before signing in.");
          // Retrying clears errorBanner on start, then SecondStepRequired must re-appear (never swallowed!)
          yield* play.click(HtmlLocator.role("button", { name: "Mark read" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Additional verification is required before signing in.");
          yield* play.click(HtmlLocator.role("button", { name: "Load more conversations" }));
          yield* play
            .expect(Locator.text("Workspace consent is required before accessing direct messages."))
            .toHaveCount(1);
          yield* play.expect(Locator.text("Maya LoadMore PII")).toHaveCount(0);

          // 3. Reviews fails with SecondStepRequired -> switching tabs clears banner and returning still renders denied state
          yield* play.click(HtmlLocator.role("button", { name: "Reviews" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Additional verification is required before signing in.");
          yield* play.click(HtmlLocator.role("button", { name: "Comments" }));
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: "Reviews" }));
          yield* play
            .expect(Locator.text("Additional verification is required before signing in."))
            .toHaveCount(1);
        }).pipe(Effect.provide(layer));
      }),
  );
});
