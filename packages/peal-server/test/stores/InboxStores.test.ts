import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { InboxAnalyticsStore } from "peal-domain-inbox/Analytics/InboxAnalyticsStore";
import { computeResponseTime, computeSourceBreakdown } from "peal-domain-inbox/Analytics/Metrics";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import { MatchIndex } from "peal-domain-inbox/Automation/MatchIndex";
import { BroadcastId } from "peal-domain-inbox/Broadcast/Broadcast.id";
import { BroadcastStore } from "peal-domain-inbox/Broadcast/BroadcastStore";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { type CommentFact, CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ContactId } from "peal-domain-inbox/Contact/Contact.id";
import { ContactStore } from "peal-domain-inbox/Contact/ContactStore";
import { CustomFieldId } from "peal-domain-inbox/Contact/CustomField.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  type ConversationRead,
  ConversationStore,
} from "peal-domain-inbox/Conversation/ConversationStore";
import { memoryInbox } from "peal-domain-inbox/Memory";
import { MentionId } from "peal-domain-inbox/Mention/Mention.id";
import { MentionStore } from "peal-domain-inbox/Mention/MentionStore";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import { ReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import { MailboxIndex } from "peal-domain-inbox/SocialAccount/MailboxIndex";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { ThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleInboxStores } from "../../src/Inbox/DrizzleStores.ts";
import { MemoryReviewLocations, ReviewLocations } from "../../src/Inbox/ReviewLocations.ts";
import { byText } from "../order.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// Every store port of the inbox, one suite run against memory and Postgres.
// Synthetic ids and text only.

type Stores =
  | CommentStore
  | ThreadIndex
  | ReviewStore
  | MentionStore
  | ContactStore
  | BroadcastStore
  | ConversationStore
  | InboxAnalyticsStore
  | MailboxIndex
  | MatchIndex
  | ReviewLocations;

const implementations: ReadonlyArray<readonly [string, Layer.Layer<Stores>, boolean]> = [
  ["memory", Layer.suspend(() => Layer.merge(memoryInbox().stores, MemoryReviewLocations)), true],
  ["drizzle", DrizzleInboxStores(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const at = (iso: string) => DateTime.makeUnsafe(iso);
const first = (take: number) => ({ after: Option.none(), take });

const ids = () => {
  const n = unique();
  return {
    ws: WorkspaceId.make(`ws-${n}`),
    account: SocialAccountId.make(`acc-${n}`),
    thread: ThreadId.make(`thread-${n}`),
    comment: (k: string) => CommentId.make(`thread-${n}/${k}`),
  };
};

const commentOf = (
  id: ReturnType<typeof ids>,
  key: string,
  over: Partial<Omit<CommentFact, "shown" | "expiredAt" | "receivedAt">> = {},
): Omit<CommentFact, "shown" | "expiredAt" | "receivedAt"> => ({
  commentId: id.comment(key),
  threadId: id.thread,
  workspaceId: id.ws,
  socialAccountId: id.account,
  platformCommentId: key,
  parentId: null,
  author: { platformId: `person-${key}`, handle: `@${key}`, displayName: null },
  authorKey: `digest-${key}`,
  fromSocialAccount: false,
  text: `Comment ${key}`,
  permalink: null,
  writtenAt: at("2026-11-30T12:00:00Z"),
  ...over,
});

for (const [name, stores, available] of implementations) {
  describe.skipIf(!available)(
    `the inbox's stores: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(stores)((it) => {
        it.effect(
          "comments: only a complete read forgets what it did not see; a gone comment keeps no text nor author",
          () =>
            Effect.gen(function* () {
              const store = yield* CommentStore;
              const id = ids();
              yield* store.write({
                threadId: id.thread,
                at: at("2026-11-30T12:10:00Z"),
                complete: true,
                comments: [commentOf(id, "a"), commentOf(id, "b")],
              });
              yield* store.write({
                threadId: id.thread,
                at: at("2026-11-30T12:20:00Z"),
                complete: false,
                comments: [commentOf(id, "a")],
              });
              let [b] = yield* store.facts([id.comment("b")]);
              assert.strictEqual(b?.shown, true);
              yield* store.write({
                threadId: id.thread,
                at: at("2026-11-30T12:30:00Z"),
                complete: true,
                comments: [commentOf(id, "a")],
              });
              [b] = yield* store.facts([id.comment("b")]);
              assert.deepStrictEqual([b?.shown, b?.text, b?.author], [false, "", null]);
              const [a] = yield* store.facts([id.comment("a")]);
              assert.deepStrictEqual(a?.receivedAt, at("2026-11-30T12:10:00Z"));
            }),
        );

        it.effect("comments: a read taken back, the platform's bound, a departure, a removal", () =>
          Effect.gen(function* () {
            const store = yield* CommentStore;
            const id = ids();
            yield* store.write({
              threadId: id.thread,
              at: at("2026-11-30T12:10:00Z"),
              complete: true,
              comments: [commentOf(id, "a")],
            });
            yield* store.write({
              threadId: id.thread,
              at: at("2026-11-30T12:20:00Z"),
              complete: false,
              comments: [commentOf(id, "a"), commentOf(id, "b")],
            });
            yield* store.retract(id.thread, at("2026-11-30T12:20:00Z"));
            assert.deepStrictEqual(
              (yield* store.facts([id.comment("a"), id.comment("b")])).map((f) => f.commentId),
              [id.comment("a")],
            );
            yield* store.expire(id.thread, at("2026-12-29T00:00:00Z"));
            const [expired] = yield* store.facts([id.comment("a")]);
            assert.deepStrictEqual(
              [expired?.text, expired?.expiredAt],
              ["", at("2026-12-29T00:00:00Z")],
            );
            yield* store.write({
              threadId: id.thread,
              at: at("2026-12-30T00:00:00Z"),
              complete: true,
              comments: [commentOf(id, "a")],
            });
            yield* store.forgetSocialAccount(id.account, false);
            assert.strictEqual((yield* store.facts([id.comment("a")]))[0]?.text, "Comment a");
            yield* store.forgetSocialAccount(id.account, true);
            assert.strictEqual((yield* store.facts([id.comment("a")]))[0]?.text, "");
            yield* store.removeThread(id.thread);
            const remaining = yield* store.facts([id.comment("a")]);
            assert.deepStrictEqual(remaining, []);
          }),
        );

        it.effect(
          "threads: due longest waiting first, and listed with what waits; marks and the account's own answer count",
          () =>
            Effect.gen(function* () {
              const index = yield* ThreadIndex;
              const store = yield* CommentStore;
              const id = ids();
              yield* index.follow({
                threadId: id.thread,
                workspaceId: id.ws,
                socialAccountId: id.account,
                platform: "mastodon",
                postId: PostId.make("post-1"),
                platformPostId: "status-1",
                publishedAt: at("2026-11-30T11:00:00Z"),
                nextReadAt: at("1990-01-01T00:00:00Z"),
              });
              const due = yield* index.due(at("1990-01-01T00:00:00Z"), 1000);
              assert.isTrue(due.some((row) => row.threadId === id.thread));
              yield* store.write({
                threadId: id.thread,
                at: at("2026-11-30T12:10:00Z"),
                complete: true,
                comments: [
                  commentOf(id, "a"),
                  commentOf(id, "b"),
                  commentOf(id, "c"),
                  commentOf(id, "own", { fromSocialAccount: true, parentId: "c" }),
                ],
              });
              yield* store.mark(id.comment("a"), { answered: true, archived: false });
              const page = yield* index.page(id.ws, {}, first(10));
              assert.deepStrictEqual(
                page.entries.map((row) => [row.threadId, row.status, row.comments, row.unanswered]),
                [[id.thread, "reading", 3, 1]],
              );
              // The filters: by account, by thread, waiting or not.
              const listedBy = (filter: Parameters<typeof index.page>[1]) =>
                index
                  .page(id.ws, filter, first(10))
                  .pipe(Effect.map((each) => each.entries.map((row) => row.threadId)));
              const byAccount = yield* listedBy({ socialAccountId: id.account });
              assert.deepStrictEqual(byAccount, [id.thread]);
              const byOtherAccount = yield* listedBy({
                socialAccountId: SocialAccountId.make(`other-${unique()}`),
              });
              assert.deepStrictEqual(byOtherAccount, []);
              const waitingThread = yield* listedBy({ threadId: id.thread, waiting: true });
              assert.deepStrictEqual(waitingThread, [id.thread]);
              const notWaitingBefore = yield* listedBy({ waiting: false });
              assert.deepStrictEqual(notWaitingBefore, []);
              yield* store.mark(id.comment("b"), { answered: false, archived: true });
              const waitingAfter = yield* listedBy({ waiting: true });
              assert.deepStrictEqual(waitingAfter, []);
              const notWaitingAfter = yield* listedBy({ waiting: false });
              assert.deepStrictEqual(notWaitingAfter, [id.thread]);
              const listed = yield* store.page(id.thread, first(10));
              assert.deepStrictEqual(
                listed.entries.map((row) => [row.commentId, row.answered]).sort(byText),
                [
                  [id.comment("a"), true],
                  [id.comment("b"), false],
                  [id.comment("c"), true],
                ].sort(byText),
              );
              yield* index.reschedule(id.thread, null);
              assert.deepStrictEqual(
                (yield* index.page(id.ws, { status: "ended" }, first(10))).entries.length,
                1,
              );
              assert.deepStrictEqual(
                (yield* index.page(id.ws, { status: "reading" }, first(10))).entries.length,
                0,
              );
              yield* index.remove(id.thread);
              const removed = yield* index.get(id.thread);
              assert.isTrue(Option.isNone(removed));
            }),
        );

        it.effect(
          "conversations: one whole listing never deletes, a second does; a complete read and a take-back delete messages",
          () =>
            Effect.gen(function* () {
              const store = yield* ConversationStore;
              const id = ids();
              const conversation = (
                key: string,
                texts: ReadonlyArray<string>,
                complete = true,
              ): ConversationRead => ({
                conversation: {
                  conversationId: ConversationId.make(`${id.account}/${key}`),
                  workspaceId: id.ws,
                  socialAccountId: id.account,
                  platform: "mastodon",
                  platformConversationId: key,
                  participants: [{ platformId: "person-1", handle: "@person", displayName: null }],
                  request: false,
                  revision: `r-${texts.length}`,
                },
                complete,
                messages: texts.map((text, i) => ({
                  platformMessageId: `${key}-${text}`,
                  fromSocialAccount: false,
                  senderId: "person-1",
                  text,
                  sentAt: DateTime.makeUnsafe(Date.parse("2026-11-30T12:00:00Z") + i * 1000),
                  files: 0,
                })),
                deleted: [],
              });
              const read = (
                n: number,
                conversations: ReadonlyArray<ConversationRead>,
                listedWhole = true,
              ) =>
                store.write({
                  socialAccountId: id.account,
                  at: at(`2026-11-30T13:0${n}:00Z`),
                  since: at("2026-11-30T00:00:00Z"),
                  listedWhole,
                  conversations,
                });
              const one = ConversationId.make(`${id.account}/one`);
              const two = ConversationId.make(`${id.account}/two`);
              const first_ = yield* read(1, [
                conversation("one", ["hi", "there"]),
                conversation("two", ["yo"]),
              ]);
              assert.deepStrictEqual([...first_.received].sort(), [one, two].sort());
              const again = yield* read(2, [
                conversation("one", ["hi", "there"]),
                conversation("two", ["yo"]),
              ]);
              assert.deepStrictEqual(again.received, []);
              yield* read(3, [conversation("one", ["hi"])]);
              const keptTwo = yield* store.facts(two);
              assert.isTrue(Option.isSome(keptTwo));
              assert.deepStrictEqual(
                (yield* store.messages(one, first(10))).entries.map((m) => m.text),
                ["hi"],
              );
              yield* read(4, [conversation("one", ["hi"])]);
              const droppedTwo = yield* store.facts(two);
              assert.isTrue(Option.isNone(droppedTwo));
              yield* store.takeBack(id.account, ["one-hi"]);
              assert.deepStrictEqual((yield* store.messages(one, first(10))).entries, []);
              const listed = yield* store.page(id.ws, {}, first(10));
              assert.deepStrictEqual(
                listed.entries.map((row) => [row.conversationId, row.unread]),
                [[one, true]],
              );
              assert.deepStrictEqual(
                (yield* store.page(id.ws, { conversationId: one }, first(10))).entries.length,
                1,
              );
              assert.deepStrictEqual(
                (yield* store.page(id.ws, { conversationId: two }, first(10))).entries.length,
                0,
              );
              assert.deepStrictEqual(
                (yield* store.page(id.ws, { socialAccountId: id.account }, first(10))).entries
                  .length,
                1,
              );
              yield* store.markRead(one, at("2026-11-30T14:00:00Z"));
              assert.deepStrictEqual(
                (yield* store.page(id.ws, {}, first(10))).entries.map((row) => row.unread),
                [false],
              );
              yield* store.purge(at("2027-01-30T00:00:00Z"));
              const purgedOne = yield* store.facts(one);
              assert.isTrue(Option.isNone(purgedOne));
            }),
        );

        it.effect(
          "reviews: kept 29 days from Google's time, deleted by a complete read, doubts kept until settled",
          () =>
            Effect.gen(function* () {
              const store = yield* ReviewStore;
              const id = ids();
              const review = (key: string, updated: string) => ({
                reviewId: ReviewId.make(`${id.account}/${key}`),
                workspaceId: id.ws,
                socialAccountId: id.account,
                platformReviewId: key,
                reviewer: null,
                stars: 5,
                text: `Review ${key}`,
                photos: 0,
                updatedAt: at(updated),
                locationReply: null,
              });
              yield* store.write({
                socialAccountId: id.account,
                at: at("2026-11-30T12:00:00Z"),
                complete: false,
                reviews: [
                  review("a", "2026-11-29T12:00:00Z"),
                  review("old", "2026-10-01T12:00:00Z"),
                ],
              });
              const expiredReview = yield* store.facts(ReviewId.make(`${id.account}/old`));
              assert.isTrue(Option.isNone(expiredReview));
              yield* store.doubt({
                reviewId: ReviewId.make(`${id.account}/a`),
                replyId: ReplyId.make("r#1"),
                socialAccountId: id.account,
                text: "Thanks",
                since: at("2026-11-30T12:00:00Z"),
              });
              assert.strictEqual((yield* store.doubts(id.account)).length, 1);
              yield* store.settle(ReplyId.make("r#1"));
              assert.strictEqual((yield* store.doubts(id.account)).length, 0);
              // Listed latest first, by location or id; a withdrawal clears the location's reply.
              yield* store.write({
                socialAccountId: id.account,
                at: at("2026-11-30T12:30:00Z"),
                complete: false,
                reviews: [{ ...review("b", "2026-11-30T10:00:00Z"), locationReply: "Thank you" }],
              });
              const pageOne = yield* store.page(id.ws, {}, first(1));
              assert.deepStrictEqual(
                pageOne.entries.map((row) => row.platformReviewId),
                ["b"],
              );
              const pageTwo = yield* store.page(
                id.ws,
                {},
                {
                  after: Option.some({
                    at: Date.parse("2026-11-30T10:00:00Z"),
                    id: `${id.account}/b`,
                  }),
                  take: 10,
                },
              );
              assert.deepStrictEqual(
                pageTwo.entries.map((row) => row.platformReviewId),
                ["a"],
              );
              assert.isNotNull(pageOne.cursor);
              assert.deepStrictEqual(
                (yield* store.page(
                  id.ws,
                  { reviewId: ReviewId.make(`${id.account}/a`) },
                  first(10),
                )).entries.length,
                1,
              );
              assert.deepStrictEqual(
                (yield* store.page(
                  id.ws,
                  { socialAccountId: SocialAccountId.make("elsewhere") },
                  first(10),
                )).entries,
                [],
              );
              yield* store.withdrawn(ReviewId.make(`${id.account}/b`));
              const withdrawn = yield* store.facts(ReviewId.make(`${id.account}/b`));
              assert.strictEqual(Option.getOrUndefined(withdrawn)?.locationReply, null);

              // Filtering by platform, minRating, maxRating, hasReply, status (including Facebook null-star recommendation).
              const fbWrite = yield* store.write({
                socialAccountId: id.account,
                at: at("2026-11-30T12:40:00Z"),
                complete: false,
                reviews: [
                  {
                    ...review("fb-rec", "2026-11-30T11:00:00Z"),
                    platform: "facebook",
                    stars: null,
                    recommendationType: "positive",
                    locationReply: null,
                  },
                  {
                    ...review("gbp-low", "2026-11-30T09:00:00Z"),
                    platform: "googleBusiness",
                    stars: 2,
                    recommendationType: null,
                    locationReply: "Sorry!",
                  },
                ],
              });
              assert.deepStrictEqual(
                [...fbWrite.received].toSorted(),
                [`${id.account}/fb-rec`, `${id.account}/gbp-low`].toSorted(),
              );
              // Re-writing the same reviews reports zero newly received ids.
              const fbRewrite = yield* store.write({
                socialAccountId: id.account,
                at: at("2026-11-30T12:41:00Z"),
                complete: false,
                reviews: [
                  {
                    ...review("fb-rec", "2026-11-30T11:00:00Z"),
                    platform: "facebook",
                    stars: null,
                    recommendationType: "positive",
                    locationReply: null,
                  },
                ],
              });
              assert.deepStrictEqual(fbRewrite.received, []);

              assert.deepStrictEqual(
                (yield* store.page(id.ws, { platform: "facebook" }, first(10))).entries.map(
                  (row) => [row.platformReviewId, row.stars, row.recommendationType],
                ),
                [["fb-rec", null, "positive"]],
              );
              assert.deepStrictEqual(
                (yield* store.page(id.ws, { minRating: 1, maxRating: 3 }, first(10))).entries.map(
                  (row) => row.platformReviewId,
                ),
                ["gbp-low"],
              );
              assert.deepStrictEqual(
                (yield* store.page(id.ws, { hasReply: true }, first(10))).entries.map(
                  (row) => row.platformReviewId,
                ),
                ["gbp-low"],
              );
              yield* store.setArchived(ReviewId.make(`${id.account}/gbp-low`), true);
              assert.deepStrictEqual(
                (yield* store.page(id.ws, { status: "archived" }, first(10))).entries.map(
                  (row) => row.platformReviewId,
                ),
                ["gbp-low"],
              );
              yield* store.setReplied(ReviewId.make(`${id.account}/fb-rec`), true);
              assert.isTrue(
                (yield* store.page(id.ws, { hasReply: true }, first(10))).entries.some(
                  (row) => row.platformReviewId === "fb-rec",
                ),
              );

              yield* store.write({
                socialAccountId: id.account,
                at: at("2026-11-30T13:00:00Z"),
                complete: true,
                reviews: [],
              });
              const removedReview = yield* store.facts(ReviewId.make(`${id.account}/a`));
              assert.isTrue(Option.isNone(removedReview));
            }),
        );

        it.effect(
          "mailboxes, matches and review locations: due, latest, rescheduled, removed",
          () =>
            Effect.gen(function* () {
              const mailboxes = yield* MailboxIndex;
              const matches = yield* MatchIndex;
              const locations = yield* ReviewLocations;
              const id = ids();
              yield* mailboxes.put({
                socialAccountId: id.account,
                workspaceId: id.ws,
                platform: "mastodon",
                since: at("1990-01-01T00:00:00Z"),
                nextReadAt: at("1990-01-01T00:00:00Z"),
              });
              assert.isTrue(
                (yield* mailboxes.due(at("1990-01-01T00:00:00Z"), 1000)).some(
                  (row) => row.socialAccountId === id.account,
                ),
              );
              yield* mailboxes.reschedule(id.account, at("1990-01-02T00:00:00Z"));
              assert.isFalse(
                (yield* mailboxes.due(at("1990-01-01T00:00:00Z"), 1000)).some(
                  (row) => row.socialAccountId === id.account,
                ),
              );
              yield* mailboxes.remove(id.account);
              const automationId = AutomationId.make(`automation-${unique()}`);
              yield* matches.record({
                automationId,
                commentId: id.comment("a"),
                outcome: { _tag: "Skipped", reason: "samePerson" },
                at: at("2026-11-30T12:00:00Z"),
              });
              yield* matches.record({
                automationId,
                commentId: id.comment("b"),
                outcome: { _tag: "Replied", replyId: ReplyId.make("b#dm1") },
                status: "pending",
                dmReplyId: ReplyId.make("b#dm1"),
                dmStatus: "pending",
                at: at("2026-11-30T13:00:00Z"),
              });
              yield* matches.attachPublicReply({
                automationId,
                commentId: id.comment("b"),
                publicReplyId: ReplyId.make("b#pub1"),
                at: at("2026-11-30T13:01:00Z"),
              });
              yield* matches.settleReply({
                replyId: ReplyId.make("b#dm1"),
                kind: "dm",
                deliveryStatus: "sent",
                failureCode: null,
                at: at("2026-11-30T13:02:00Z"),
              });
              yield* matches.settleReply({
                replyId: ReplyId.make("b#pub1"),
                kind: "reply",
                deliveryStatus: "failed",
                failureCode: "gone",
                at: at("2026-11-30T13:03:00Z"),
              });
              assert.deepStrictEqual(
                (yield* matches.latest(automationId, 10)).map((row) => row.commentId),
                [id.comment("b"), id.comment("a")],
              );
              const failedRows = yield* matches.latest(automationId, 10, "failed");
              assert.strictEqual(failedRows.length, 1);
              assert.strictEqual(failedRows[0]?.dmStatus, "sent");
              assert.strictEqual(failedRows[0]?.publicReplyStatus, "failed");
              assert.strictEqual(failedRows[0]?.failureCode, "gone");

              yield* matches.recordMiss({
                automationId,
                commentId: id.comment("m1"),
                textSnippet: "nice post",
                writtenAt: at("2026-11-30T12:30:00Z"),
                at: at("2026-11-30T12:31:00Z"),
              });
              const missRows = yield* matches.misses(automationId, 10);
              assert.strictEqual(missRows.length, 1);
              assert.strictEqual(missRows[0]?.textSnippet, "nice post");

              yield* matches.recordMessageTrigger({
                socialAccountId: id.account,
                platformMessageId: "mid-story-1",
                kind: "story_reply",
                at: at("2026-11-30T12:32:00Z"),
              });
              const triggerKind = yield* matches.messageTrigger(id.account, "mid-story-1");
              assert.strictEqual(triggerKind, "story_reply");
              const unknownTrigger = yield* matches.messageTrigger(id.account, "mid-unknown");
              assert.strictEqual(unknownTrigger, null);

              yield* matches.remove(automationId);
              const latestAfterRemove = yield* matches.latest(automationId, 10);
              assert.deepStrictEqual(latestAfterRemove, []);
              const missesAfterRemove = yield* matches.misses(automationId, 10);
              assert.deepStrictEqual(missesAfterRemove, []);
              yield* locations.follow(id.account, id.ws, at("1990-01-01T00:00:00Z"));
              assert.isTrue(
                (yield* locations.due(at("1990-01-01T00:00:00Z"), 1000)).some(
                  (row) => row.socialAccountId === id.account,
                ),
              );
              yield* locations.forget(id.account);
              assert.isFalse(
                (yield* locations.due(at("1990-01-01T00:00:00Z"), 1000)).some(
                  (row) => row.socialAccountId === id.account,
                ),
              );
            }),
        );

        it.effect(
          "mentions: upserts with deduped received list, filters, paginates, marks replied, and erases cleanly",
          () =>
            Effect.gen(function* () {
              const store = yield* MentionStore;
              const id = ids();
              const otherAcc = SocialAccountId.make(`acc-other-${unique()}`);
              const m1 = MentionId.make(`${id.account}/ig-m1`);
              const m2 = MentionId.make(`${otherAcc}/fb-m2`);
              const firstUpsert = yield* store.upsert([
                {
                  mentionId: m1,
                  workspaceId: id.ws,
                  socialAccountId: id.account,
                  platform: "instagram",
                  platformMentionId: "ig-m1",
                  kind: "media",
                  mediaId: "ig-m1",
                  commentId: null,
                  author: { platformId: "u1", handle: "@alice", displayName: null },
                  text: "Love this brand",
                  permalink: "https://instagram.test/p/ig-m1",
                  mentionedAt: at("2026-12-05T10:00:00Z"),
                  receivedAt: at("2026-12-05T10:01:00Z"),
                  repliedAt: null,
                  lastReplyId: null,
                },
                {
                  mentionId: m2,
                  workspaceId: id.ws,
                  socialAccountId: otherAcc,
                  platform: "facebook",
                  platformMentionId: "fb-m2",
                  kind: "post",
                  mediaId: "fb-m2",
                  commentId: null,
                  author: { platformId: "u2", handle: "", displayName: "Bob" },
                  text: "Tagged the page",
                  permalink: null,
                  mentionedAt: at("2026-12-05T11:00:00Z"),
                  receivedAt: at("2026-12-05T11:01:00Z"),
                  repliedAt: null,
                  lastReplyId: null,
                },
              ]);
              assert.strictEqual(firstUpsert.received.length, 2);

              // Second upsert of m1 updates text without re-emitting it as newly received.
              const secondUpsert = yield* store.upsert([
                {
                  mentionId: m1,
                  workspaceId: id.ws,
                  socialAccountId: id.account,
                  platform: "instagram",
                  platformMentionId: "ig-m1",
                  kind: "media",
                  mediaId: "ig-m1",
                  commentId: null,
                  author: { platformId: "u1", handle: "@alice", displayName: null },
                  text: "Love this brand (updated)",
                  permalink: "https://instagram.test/p/ig-m1",
                  mentionedAt: at("2026-12-05T10:00:00Z"),
                  receivedAt: at("2026-12-05T12:00:00Z"),
                  repliedAt: null,
                  lastReplyId: null,
                },
              ]);
              assert.strictEqual(secondUpsert.received.length, 0);

              yield* store.markReplied(m1, "reply-123", at("2026-12-05T12:30:00Z"));
              const loaded = yield* store.get(m1);
              assert.isTrue(Option.isSome(loaded));
              assert.strictEqual(Option.getOrThrow(loaded).lastReplyId, "reply-123");
              assert.strictEqual(Option.getOrThrow(loaded).text, "Love this brand (updated)");

              // Filter by replied & platform & keyset pagination
              const repliedOnly = yield* store.page(id.ws, { replied: true }, first(10));
              assert.deepStrictEqual(
                repliedOnly.entries.map((r) => r.mentionId),
                [m1],
              );
              const unrepliedOnly = yield* store.page(id.ws, { replied: false }, first(10));
              assert.deepStrictEqual(
                unrepliedOnly.entries.map((r) => r.mentionId),
                [m2],
              );
              const page1 = yield* store.page(id.ws, {}, first(1));
              assert.deepStrictEqual(
                page1.entries.map((r) => r.mentionId),
                [m2],
              );
              assert.isNotNull(page1.cursor);

              yield* store.forgetSocialAccount(id.account);
              const afterForget = yield* store.page(id.ws, {}, first(10));
              assert.deepStrictEqual(
                afterForget.entries.map((r) => r.mentionId),
                [m2],
              );

              yield* store.removeWorkspace(id.ws);
              const afterErase = yield* store.page(id.ws, {}, first(10));
              assert.deepStrictEqual(afterErase.entries, []);
            }),
        );

        it.effect(
          "contacts & custom fields: creates, auto-links participants preserving opt-out, filters by tags/search, bulk updates, sets/deletes fields, and erases cleanly",
          () =>
            Effect.gen(function* () {
              const store = yield* ContactStore;
              const conversations = yield* ConversationStore;
              const id = ids();

              const def = yield* store.createCustomField({
                fieldId: CustomFieldId.make(`fld-${unique()}`),
                workspaceId: id.ws,
                name: "Plan Tier",
                slug: "plan_tier",
                type: "select",
                description: "Customer tier",
                options: ["starter", "pro"],
                createdAt: at("2026-12-05T09:00:00Z"),
                updatedAt: at("2026-12-05T09:00:00Z"),
              });
              assert.isTrue(Option.isSome(def));
              // Duplicate slug in same workspace returns None.
              const dup = yield* store.createCustomField({
                fieldId: CustomFieldId.make(`fld-dup-${unique()}`),
                workspaceId: id.ws,
                name: "Duplicate",
                slug: "plan_tier",
                type: "text",
                description: null,
                options: [],
                createdAt: at("2026-12-05T09:01:00Z"),
                updatedAt: at("2026-12-05T09:01:00Z"),
              });
              assert.isTrue(Option.isNone(dup));

              // Auto-link participant creates subscribed contact, then opt-out is preserved on re-link.
              yield* store.linkParticipants({
                workspaceId: id.ws,
                socialAccountId: id.account,
                platform: "instagram",
                participants: [{ platformId: "ig-p1", handle: "@claire", displayName: "Claire" }],
                interactedAt: at("2026-12-05T10:00:00Z"),
              });
              const listed = yield* store.page(id.ws, { search: "claire" }, first(10));
              assert.strictEqual(listed.entries.length, 1);
              const linkedId = listed.entries[0]!.contactId;
              assert.strictEqual(listed.entries[0]!.isSubscribed, true);

              yield* store.update(
                id.ws,
                linkedId,
                { isSubscribed: false, tags: ["VIP", "beta"] },
                at("2026-12-05T10:05:00Z"),
              );
              // Re-linking from a new message updates lastInteractionAt without flipping isSubscribed back to true!
              yield* store.linkParticipants({
                workspaceId: id.ws,
                socialAccountId: id.account,
                platform: "instagram",
                participants: [{ platformId: "ig-p1", handle: "@claire", displayName: "Claire" }],
                interactedAt: at("2026-12-05T10:30:00Z"),
              });
              const reloadedOption = yield* store.get(id.ws, linkedId);
              const reloaded = Option.getOrThrow(reloadedOption);
              assert.strictEqual(reloaded.isSubscribed, false);
              assert.strictEqual(
                DateTime.toEpochMillis(reloaded.lastInteractionAt!),
                DateTime.toEpochMillis(at("2026-12-05T10:30:00Z")),
              );

              // Custom field set + delete + cascade delete on definition removal
              const withFieldOption = yield* store.setFieldValue(
                id.ws,
                linkedId,
                "plan_tier",
                "pro",
                at("2026-12-05T10:35:00Z"),
              );
              const withField = Option.getOrThrow(withFieldOption);
              assert.deepStrictEqual(withField.fields, { plan_tier: "pro" });

              // participantKeysWithTags + ConversationStore participantKeys filter
              const keys = yield* store.participantKeysWithTags(id.ws, ["vip"]);
              assert.deepStrictEqual(keys, ["instagram:ig-p1"]);
              const convId = ConversationId.make(`${id.account}/c-vip`);
              yield* conversations.upsertOutbound({
                conversationId: convId,
                workspaceId: id.ws,
                socialAccountId: id.account,
                platform: "instagram",
                platformConversationId: "c-vip",
                participants: [{ platformId: "ig-p1", handle: "@claire", displayName: "Claire" }],
                at: at("2026-12-05T10:36:00Z"),
              });
              const filteredConvs = yield* conversations.page(
                id.ws,
                { participantKeys: keys },
                first(10),
              );
              assert.deepStrictEqual(
                filteredConvs.entries.map((c) => c.conversationId),
                [convId],
              );

              // Bulk operations
              const manual = yield* store.create({
                contactId: ContactId.make(`cnt-${unique()}`),
                workspaceId: id.ws,
                displayName: "Manual Contact",
                email: "manual@example.test",
                phone: null,
                notes: null,
                tags: [],
                isSubscribed: true,
                channels: [],
                fields: {},
                lastInteractionAt: null,
                createdAt: at("2026-12-05T08:00:00Z"),
                updatedAt: at("2026-12-05T08:00:00Z"),
              });
              const bulkRes = yield* store.bulk(
                id.ws,
                [linkedId, manual.contactId],
                { _tag: "AddTags", tags: ["launch"] },
                at("2026-12-05T10:40:00Z"),
              );
              assert.strictEqual(bulkRes.affected, 2);
              const auto = yield* store.autocomplete(id.ws, "manual@", 5);
              assert.deepStrictEqual(
                auto.map((c) => c.contactId),
                [manual.contactId],
              );

              // Deleting definition cascades its values
              const fieldDeleted = yield* store.deleteCustomField(
                id.ws,
                Option.getOrThrow(def).fieldId,
              );
              assert.isTrue(fieldDeleted);
              const afterDefDeleteOption = yield* store.get(id.ws, linkedId);
              const afterDefDelete = Option.getOrThrow(afterDefDeleteOption);
              assert.deepStrictEqual(afterDefDelete.fields, {});

              // Workspace erasure wipes all contacts & fields
              yield* store.removeWorkspace(id.ws);
              const afterErase = yield* store.page(id.ws, {}, first(10));
              assert.deepStrictEqual(afterErase.entries, []);
              const remainingFields = yield* store.listCustomFields(id.ws);
              assert.deepStrictEqual(remainingFields, []);
            }),
        );

        it.effect(
          "broadcasts: CRUD, recipient dedup, atomic idempotent claimRecipient, dueScheduled, departure & erasure",
          () =>
            Effect.gen(function* () {
              const store = yield* BroadcastStore;
              const id = ids();
              const bcId = BroadcastId.make(`bc-${unique()}`);
              const otherBcId = BroadcastId.make(`bc-${unique()}`);
              const contactA = ContactId.make(`cnt-${unique()}`);
              const contactB = ContactId.make(`cnt-${unique()}`);

              const created = yield* store.create({
                broadcastId: bcId,
                workspaceId: id.ws,
                socialAccountId: id.account,
                platform: "whatsapp",
                name: "Product Launch",
                text: "Hello world",
                template: { name: "launch_v1", language: "en_US" },
                tags: ["vip"],
                status: "draft",
                scheduledAt: null,
                startedAt: null,
                completedAt: null,
                createdAt: at("2026-12-05T10:00:00Z"),
                updatedAt: at("2026-12-05T10:00:00Z"),
              });
              assert.strictEqual(created.status, "draft");
              assert.strictEqual(created.counts.total, 0);

              // Update draft
              const updatedOption = yield* store.update(
                id.ws,
                bcId,
                { name: "Product Launch v2" },
                at("2026-12-05T10:05:00Z"),
              );
              const updated = Option.getOrThrow(updatedOption);
              assert.strictEqual(updated.name, "Product Launch v2");

              // Add recipients with deduplication
              const added1 = yield* store.addRecipients(
                id.ws,
                bcId,
                [
                  { contactId: contactA, platformUserId: "wa-a" },
                  { contactId: contactB, platformUserId: "wa-b" },
                  { contactId: contactA, platformUserId: "wa-a" },
                ],
                at("2026-12-05T10:06:00Z"),
              );
              assert.deepStrictEqual(added1, { added: 2, total: 2 });
              const added2 = yield* store.addRecipients(
                id.ws,
                bcId,
                [{ contactId: contactA, platformUserId: "wa-a" }],
                at("2026-12-05T10:07:00Z"),
              );
              assert.deepStrictEqual(added2, { added: 0, total: 2 });

              // Atomic idempotent claimRecipient: only the first claim succeeds!
              const firstClaim = yield* store.claimRecipient(
                bcId,
                contactA,
                at("2026-12-05T10:10:00Z"),
              );
              const secondClaim = yield* store.claimRecipient(
                bcId,
                contactA,
                at("2026-12-05T10:10:01Z"),
              );
              assert.strictEqual(firstClaim, true);
              assert.strictEqual(secondClaim, false);

              yield* store.settleRecipient(bcId, contactA, {
                status: "sent",
                platformMessageId: "wamid.123",
                at: at("2026-12-05T10:10:02Z"),
              });
              yield* store.claimRecipient(bcId, contactB, at("2026-12-05T10:10:03Z"));
              yield* store.settleRecipient(bcId, contactB, {
                status: "skipped",
                reason: "unsubscribed",
                at: at("2026-12-05T10:10:04Z"),
              });

              const fetchedOption = yield* store.get(id.ws, bcId);
              const fetched = Option.getOrThrow(fetchedOption);
              assert.deepStrictEqual(fetched.counts, {
                total: 2,
                pending: 0,
                sending: 0,
                sent: 1,
                failed: 0,
                skipped: 1,
              });

              const skippedPage = yield* store.pageRecipients(
                id.ws,
                bcId,
                { status: "skipped" },
                first(10),
              );
              assert.strictEqual(skippedPage.entries.length, 1);
              assert.strictEqual(skippedPage.entries[0]?.failureReason, "unsubscribed");

              // Schedule another broadcast and verify dueScheduled
              yield* store.create({
                broadcastId: otherBcId,
                workspaceId: id.ws,
                socialAccountId: id.account,
                platform: "telegram",
                name: "Scheduled Note",
                text: "Scheduled text",
                tags: [],
                status: "draft",
                scheduledAt: null,
                startedAt: null,
                completedAt: null,
                createdAt: at("2026-12-05T10:15:00Z"),
                updatedAt: at("2026-12-05T10:15:00Z"),
              });
              yield* store.setStatus(id.ws, otherBcId, "scheduled", {
                scheduledAt: at("2026-12-05T11:00:00Z"),
                at: at("2026-12-05T10:16:00Z"),
              });
              const notDueYet = yield* store.dueScheduled(at("2026-12-05T10:59:00Z"), 10);
              assert.isFalse(notDueYet.some((b) => b.broadcastId === otherBcId));
              const dueNow = yield* store.dueScheduled(at("2026-12-05T11:01:00Z"), 10);
              assert.isTrue(dueNow.some((b) => b.broadcastId === otherBcId));

              // Atomic broadcast claim, heartbeat, CAS status guard, and stale lease recovery
              const claimed = yield* store.claimBroadcast(
                id.ws,
                otherBcId,
                at("2026-12-05T11:01:00Z"),
              );
              assert.isTrue(Option.isSome(claimed));
              assert.strictEqual(Option.getOrThrow(claimed).status, "sending");
              // Second claim on already-sending broadcast fails atomically
              const secondClaimAttempt = yield* store.claimBroadcast(
                id.ws,
                otherBcId,
                at("2026-12-05T11:01:01Z"),
              );
              assert.isTrue(Option.isNone(secondClaimAttempt));
              // Heartbeat advances updatedAt while sending
              const heartbeated = yield* store.heartbeatSending(
                id.ws,
                otherBcId,
                at("2026-12-05T11:03:00Z"),
              );
              assert.strictEqual(heartbeated, true);
              // Not stale at 11:05 when cutoff is 11:00
              const staleEarly = yield* store.staleSending(at("2026-12-05T11:00:00Z"), 10);
              assert.isFalse(staleEarly.some((b) => b.broadcastId === otherBcId));
              // Stale when cutoff is 11:04 (>= updatedAt 11:03)
              const staleLate = yield* store.staleSending(at("2026-12-05T11:04:00Z"), 10);
              assert.isTrue(staleLate.some((b) => b.broadcastId === otherBcId));
              // Atomic stale reclaim succeeds once; second concurrent reclaim fails
              const reclaimed1 = yield* store.claimStaleBroadcast(
                id.ws,
                otherBcId,
                at("2026-12-05T11:04:00Z"),
                at("2026-12-05T11:09:00Z"),
              );
              assert.isTrue(Option.isSome(reclaimed1));
              const reclaimed2 = yield* store.claimStaleBroadcast(
                id.ws,
                otherBcId,
                at("2026-12-05T11:04:00Z"),
                at("2026-12-05T11:09:00Z"),
              );
              assert.isTrue(Option.isNone(reclaimed2));

              // Fail stale sending recipient and verify settleRecipient cannot overwrite it
              const contactC = ContactId.make(`cnt-${unique()}`);
              yield* store.addRecipients(
                id.ws,
                otherBcId,
                [{ contactId: contactC, platformUserId: "tg-c" }],
                at("2026-12-05T11:01:00Z"),
              );
              const claimedRecipientC = yield* store.claimRecipient(
                otherBcId,
                contactC,
                at("2026-12-05T11:02:00Z"),
              );
              assert.strictEqual(claimedRecipientC, true);
              const failedCount = yield* store.failStaleRecipients(
                at("2026-12-05T11:04:00Z"),
                "interrupted",
                at("2026-12-05T11:09:00Z"),
                otherBcId,
              );
              assert.strictEqual(failedCount, 1);
              yield* store.settleRecipient(otherBcId, contactC, {
                status: "sent",
                platformMessageId: "late-zombie-msg",
                at: at("2026-12-05T11:10:00Z"),
              });
              const afterZombieOption = yield* store.get(id.ws, otherBcId);
              const afterZombie = Option.getOrThrow(afterZombieOption);
              assert.strictEqual(afterZombie.counts.failed, 1);
              assert.strictEqual(afterZombie.counts.sent, 0);

              // Cancel broadcast and verify CAS finalization cannot overwrite "cancelled"
              yield* store.setStatus(id.ws, otherBcId, "cancelled", {
                scheduledAt: null,
                at: at("2026-12-05T11:11:00Z"),
              });
              const heartbeatCancelled = yield* store.heartbeatSending(
                id.ws,
                otherBcId,
                at("2026-12-05T11:11:01Z"),
              );
              assert.strictEqual(heartbeatCancelled, false);
              const blockedOverwrite = yield* store.setStatus(id.ws, otherBcId, "completed", {
                expectedStatuses: ["sending"],
                completedAt: at("2026-12-05T11:11:02Z"),
                at: at("2026-12-05T11:11:02Z"),
              });
              assert.isTrue(Option.isNone(blockedOverwrite));
              const cancelledBroadcast = yield* store.get(id.ws, otherBcId);
              assert.strictEqual(Option.getOrThrow(cancelledBroadcast).status, "cancelled");

              // Workspace erasure wipes all broadcasts and recipients
              yield* store.removeWorkspace(id.ws);
              const afterErase = yield* store.page(id.ws, {}, first(10));
              assert.deepStrictEqual(afterErase.entries, []);
              const erasedBroadcast = yield* store.get(id.ws, bcId);
              assert.strictEqual(Option.isNone(erasedBroadcast), true);
            }),
        );

        it.effect(
          "analytics: aggregates DMs, comments, reviews, and mentions identically on memory and Postgres, with workspace isolation",
          () =>
            Effect.gen(function* () {
              const analytics = yield* InboxAnalyticsStore;
              const conversations = yield* ConversationStore;
              const comments = yield* CommentStore;
              const threads = yield* ThreadIndex;
              const reviews = yield* ReviewStore;
              const mentions = yield* MentionStore;
              const id = ids();
              const convId = ConversationId.make(`${id.account}/analytics-c1`);

              yield* conversations.write({
                socialAccountId: id.account,
                at: at("2026-12-05T10:10:00Z"),
                since: at("2026-12-05T09:00:00Z"),
                listedWhole: true,
                conversations: [
                  {
                    conversation: {
                      conversationId: convId,
                      workspaceId: id.ws,
                      socialAccountId: id.account,
                      platform: "instagram",
                      platformConversationId: "analytics-c1",
                      participants: [{ platformId: "ig-u1", handle: "@u1", displayName: "U1" }],
                      request: false,
                      revision: "rev-a",
                    },
                    complete: true,
                    deleted: [],
                    messages: [
                      {
                        platformMessageId: "am-1",
                        fromSocialAccount: false,
                        senderId: "ig-u1",
                        text: "Need help",
                        sentAt: at("2026-12-05T10:00:00Z"),
                        files: 0,
                      },
                      {
                        platformMessageId: "am-2",
                        fromSocialAccount: true,
                        senderId: "acct",
                        text: "Happy to help",
                        sentAt: at("2026-12-05T10:02:00Z"),
                        files: 0,
                      },
                    ],
                  },
                ],
              });
              yield* conversations.setStatus(convId, "archived");

              yield* threads.follow({
                threadId: id.thread,
                workspaceId: id.ws,
                socialAccountId: id.account,
                platform: "instagram",
                postId: PostId.make(`post-${unique()}`),
                platformPostId: "ig-post-1",
                publishedAt: at("2026-12-05T09:00:00Z"),
                nextReadAt: at("2026-12-05T11:00:00Z"),
              });
              yield* comments.write({
                threadId: id.thread,
                at: at("2026-12-05T10:05:00Z"),
                complete: true,
                comments: [commentOf(id, "an-c1", { writtenAt: at("2026-12-05T10:05:00Z") })],
              });

              yield* reviews.write({
                socialAccountId: id.account,
                at: at("2026-12-05T10:06:00Z"),
                complete: true,
                reviews: [
                  {
                    reviewId: ReviewId.make(`${id.account}/rev-an-1`),
                    workspaceId: id.ws,
                    socialAccountId: id.account,
                    platform: "facebook",
                    platformReviewId: "rev-an-1",
                    reviewer: "Reviewer",
                    stars: null,
                    recommendationType: "positive",
                    text: "Recommended!",
                    photos: 0,
                    updatedAt: at("2026-12-05T10:06:00Z"),
                    locationReply: null,
                  },
                ],
              });

              yield* mentions.upsert([
                {
                  mentionId: MentionId.make(`${id.account}/men-an-1`),
                  workspaceId: id.ws,
                  socialAccountId: id.account,
                  platform: "instagram",
                  platformMentionId: "men-an-1",
                  kind: "comment",
                  mediaId: "m-1",
                  commentId: "c-1",
                  author: null,
                  text: "@brand hello",
                  permalink: null,
                  mentionedAt: at("2026-12-05T10:07:00Z"),
                  receivedAt: at("2026-12-05T10:07:00Z"),
                  repliedAt: null,
                  lastReplyId: null,
                },
              ]);

              const events = yield* analytics.events(id.ws, {
                fromUtc: at("2026-12-05T00:00:00Z"),
                toUtcExclusive: at("2026-12-06T00:00:00Z"),
              });
              const breakdown = computeSourceBreakdown(events);
              assert.strictEqual(breakdown.total, 5);
              assert.deepStrictEqual(
                breakdown.byKind.map((k) => [k.kind, k.count]),
                [
                  ["dm", 2],
                  ["comment", 1],
                  ["review", 1],
                  ["mention", 1],
                ],
              );

              const convList = yield* analytics.conversations(id.ws, {
                fromUtc: at("2026-12-05T00:00:00Z"),
                toUtcExclusive: at("2026-12-06T00:00:00Z"),
                status: "archived",
              });
              assert.strictEqual(convList.length, 1);
              const rt = computeResponseTime(convList);
              assert.strictEqual(rt.medianFirstResponseSeconds, 120);
              assert.strictEqual(rt.medianResolutionSeconds, 120);

              const singleOption = yield* analytics.conversation(id.ws, convId);
              const single = Option.getOrThrow(singleOption);
              assert.strictEqual(single.messages.length, 2);
              const otherWorkspaceView = yield* analytics.conversation(
                WorkspaceId.make(`ws-other-${unique()}`),
                convId,
              );
              assert.strictEqual(Option.isNone(otherWorkspaceView), true);
            }),
        );
      });
    },
  );
}
