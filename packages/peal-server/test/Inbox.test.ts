import { createHmac } from "node:crypto";
import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { Announcements as InboxAnnouncements } from "peal-domain-inbox/Announcements";
import { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { ReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { type Actor, member, system } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { AccountDirectory } from "../src/Inbox/AccountDirectory.ts";
import { MemoryAccountDirectory } from "../src/Inbox/AccountDirectory.ts";
import { DrizzleInboxStores } from "../src/Inbox/DrizzleStores.ts";
import {
  FakeInbox,
  FakeInboxLive,
  plantComments,
  plantConversation,
  plantReview,
} from "../src/Inbox/FakeInbox.ts";
import { InboxGate } from "../src/Inbox/GateLive.ts";
import {
  hostInbox,
  InboxApi,
  InboxInternalApi,
  inboxClients,
  MemoryInboxStores,
} from "../src/Inbox/Host.ts";
import { InboxMeter } from "../src/Inbox/InboxMeter.ts";
import { InboxPlatforms } from "../src/Inbox/InboxPlatforms.ts";
import { inboxSettingsFor } from "../src/Inbox/InboxSettings.ts";
import { receiveMetaEvents, signedBy } from "../src/Inbox/PlatformEvents.ts";
import { ReviewLocations } from "../src/Inbox/ReviewLocations.ts";
import { sweepComments, sweepMessages, sweepReviews } from "../src/Inbox/Sweeps.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./stores/support.ts";
import { actingAs, apart, atLeastOf, eventually } from "./support.ts";

// The inbox hosted end to end, in process, over the other models in
// memory: social accounts connected through their model, the fake platform
// behind the social accounts' gate; comments read by the sweep, listed, answered
// once (an answer lost is never sent again); messages turned on in person,
// read, listed and answered; a platform's event that nudges a read; a
// review's reply whose answer was lost, settled by the next read.
// Synthetic ids, tokens and text only.

/** An `Audited` that records nothing: the audit logs are another model's test. */
const PassThrough = Layer.succeed(Audited, (effect) => effect);

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    INDEX_DATABASE_URL: databaseUrl === "" ? "postgres://unused" : databaseUrl,
  }),
);

type Stores = Layer.Success<typeof MemoryInboxStores>;

const worldOf = (stores: Layer.Layer<Stores>) => {
  // The server, built apart: it hosts the inbox too, and the test's own host
  // (on its stores, with its fake inbox) must share none of it. The social
  // accounts' host comes with it, last, for `connect`.
  const peal = pealInMemory();
  const server = apart(Layer.mergeAll(peal.clients, peal.socialAccounts));
  const adapters = Layer.effect(
    InboxPlatforms,
    Effect.map(FakeInbox, (fake) => ({ of: () => fake.adapter })),
  );
  // The test's fake inbox and its adapters, given last: they win over the server's own.
  const deps = Layer.mergeAll(Domain.InMemory, stores, server, inboxSettingsFor()).pipe(
    Layer.provideMerge(adapters),
    Layer.provideMerge(FakeInboxLive),
  );
  // What the inbox tells the webhooks and notifications: nothing here (the reactions' own test hears it).
  const quiet = Layer.succeed(
    InboxAnnouncements,
    InboxAnnouncements.of({ announce: () => Effect.void }),
  );
  const inbox = hostInbox(Layer.mergeAll(actingAs(system("inbox-test")), PassThrough)).pipe(
    Layer.provide(deps),
    Layer.provide(quiet),
  );
  // Each model's Layer provides the one `Model.Internals` in scope: the
  // social accounts' come last, for `connect`; the inbox's protocol is
  // given its own host (built once, shared by the world's memo map).
  // The test's own inbox clients last: the server's clients hold the server's inbox ones too.
  const layer = Layer.mergeAll(inbox, deps, server, inboxClients(inbox)).pipe(
    Layer.provideMerge(settings),
  );
  /** A client of the inbox's member Api acting as `actor`. */
  const asActor = (actor: Actor) =>
    // The actor's session last: it wins over the host's own.
    InboxApi.pipe(
      Domain.protocolInProcess,
      Layer.provide(Layer.merge(inbox, actingAs(actor))),
      Layer.build,
      Effect.flatMap((protocol) => Effect.provide(InboxApi.client, protocol)),
    );
  return { layer, asActor };
};

/** A social account connected on the fake platform by a member of `ws`. */
const connect = (ws: WorkspaceId, platform: Platform, name: string) =>
  Effect.gen(function* () {
    const accounts = yield* SocialAccountsInternalApi.pipe(
      Domain.protocolInProcess,
      Layer.build,
      Effect.flatMap((protocol) => Effect.provide(SocialAccountsInternalApi.client, protocol)),
      Effect.provide(actingAs(member(ws, ["social-accounts:connect"]))),
    );
    const vault = yield* TokenVault;
    const accountId = SocialAccountId.make(`acc_${name}`);
    const generation = yield* vault.save(
      accountId,
      platform,
      { accessToken: `synthetic-fake-token-${name}`, refreshToken: null },
      "signIn",
    );
    yield* accounts
      .ConnectAccount(
        {
          accountId,
          claim: yield* claimOf(ws, platform, `fake-${name}`),
          workspaceId: ws,
          platform,
          login: null,
          platformAccountId: `fake-${name}`,
          handle: `@${name}@fake.invalid`,
          displayName: null,
          avatarUrl: null,
          scopes: [],
          lifetime: { _tag: "Lasting" },
          generation: Generation.make(generation),
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const reads = yield* SocialAccountsInternalApi.Client;
    yield* eventually(
      reads.Access.get(accountId, { atLeast: [] }).pipe(Effect.orDie),
      (access) => access?._tag === "Connected",
    );

    return accountId;
  });

const stores = {
  memory: [MemoryInboxStores, true] as const,
  postgres: [
    Layer.mergeAll(
      DrizzleInboxStores(url).pipe(Layer.provide(Migrated)),
      MemoryAccountDirectory,
    ).pipe(Layer.orDie),
    databaseUrl !== "",
  ] as const,
};

const answerer = ["inbox:read", "inbox:reply"];
const messenger = ["inbox:read", "messages:read", "messages:send", "messages:manage"];
const inPerson = { _tag: "Session", secondFactor: false } as const;

for (const [where, [store, available]] of Object.entries(stores)) {
  describe.skipIf(!available)(
    `the inbox hosted: ${where}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      it.live(
        "an X thread's read is claimed on billing's xApi meter first: refused, X is not asked; nothing read, it is given back",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-x-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "x", name);
              const fake = yield* FakeInbox;
              const inbox = yield* InboxInternalApi.Client;
              const threadId = ThreadId.make(`target-x-${name}`);
              const followed = yield* inbox.FollowThread(
                {
                  threadId,
                  workspaceId: ws,
                  socialAccountId: accountId,
                  postId: PostId.make(`post-x-${name}`),
                  platformPostId: `x-${name}`,
                  platform: "x",
                  publishedAt: DateTime.makeUnsafe(Date.now() - 120_000),
                },
                { commandId: `follow:${threadId}` },
              );
              const now = yield* DateTime.now;
              yield* inbox
                .Due({ before: now, limit: 1_000 }, { atLeast: atLeastOf(followed.commits) })
                .pipe(Effect.orDie);
              const claims: Array<string> = [];
              const returned: Array<string> = [];
              // The sweep reads every thread due in the database, other suites' too: only this thread's reads count.
              const ours = (readId: string) => readId.startsWith(`${threadId}@`);
              const meterThat = (answer: "refused" | { readonly metered: boolean }) =>
                InboxMeter.of({
                  claim: ({ platform, readId }) =>
                    Effect.sync(() => {
                      if (ours(readId)) claims.push(`${platform}:${readId}`);
                      return ours(readId) ? answer : "refused";
                    }),
                  giveBack: ({ readId }) =>
                    Effect.sync(() => {
                      if (ours(readId)) returned.push(readId);
                    }),
                });
              // Past the workspace's room: put off, X never asked.
              yield* sweepComments(now).pipe(
                Effect.provideService(InboxMeter, meterThat("refused")),
              );
              assert.deepStrictEqual(claims, [`x:${threadId}@${DateTime.formatIso(now)}`]);
              assert.deepStrictEqual((yield* fake.state).reads, []);
              // Claimed and metered; the post is gone on X (nothing planted): the unit is given back.
              const later = DateTime.add(now, { hours: 2 });
              yield* sweepComments(later).pipe(
                Effect.provideService(InboxMeter, meterThat({ metered: true })),
              );
              assert.deepStrictEqual((yield* fake.state).reads, ["comments"]);
              assert.deepStrictEqual(returned, [`${threadId}@${DateTime.formatIso(later)}`]);
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "comments are read, listed and answered once; a lost answer is never sent again",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "mastodon", name);
              const fake = yield* FakeInbox;
              const post = `status-${name}`;
              const writtenAt = DateTime.makeUnsafe(Date.now() - 60_000);
              yield* fake.change(
                plantComments(post, [
                  {
                    platformCommentId: `c1-${name}`,
                    parentId: null,
                    author: { platformId: "person-1", handle: "@one", displayName: null },
                    fromSocialAccount: false,
                    text: "First!",
                    permalink: null,
                    writtenAt,
                  },
                  {
                    platformCommentId: `c2-${name}`,
                    parentId: null,
                    author: { platformId: "person-2", handle: "@two", displayName: null },
                    fromSocialAccount: false,
                    text: "Second",
                    permalink: null,
                    writtenAt,
                  },
                ]),
              );

              // Publishing's policy follows the post: here the system sends it.
              const inbox = yield* InboxInternalApi.Client;
              const threadId = ThreadId.make(`target-${name}`);
              const followed = yield* inbox.FollowThread(
                {
                  threadId,
                  workspaceId: ws,
                  socialAccountId: accountId,
                  postId: PostId.make(`post-${name}`),
                  platformPostId: post,
                  platform: "mastodon",
                  publishedAt: DateTime.makeUnsafe(Date.now() - 120_000),
                },
                { commandId: `follow:${threadId}` },
              );
              // The sweep reads what the `Schedule` projection says is due, and a
              // command's `strong` waits for views only: wait until the projection
              // has the thread, as the cron's next run would find it.
              const now = yield* DateTime.now;
              const due = yield* inbox
                .Due({ before: now, limit: 1_000 }, { atLeast: atLeastOf(followed.commits) })
                .pipe(Effect.orDie);
              assert.isTrue(due.some((row) => row.threadId === threadId));
              yield* sweepComments(now);
              assert.deepStrictEqual((yield* fake.state).reads, ["comments"]);

              const members = yield* world.asActor(member(ws, answerer));
              const threads = yield* eventually(
                members.Threads({}, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries[0]?.comments === 2,
              );
              assert.deepStrictEqual(
                threads.entries.map((row) => [row.threadId, row.unanswered]),
                [[threadId, 2]],
              );
              const comments = yield* members
                .Comments({ threadId }, { atLeast: [] })
                .pipe(Effect.orDie);
              const [second, first] = comments.entries;
              assert.deepStrictEqual([first?.text, second?.text], ["First!", "Second"]);

              // A reply goes out once.
              const {
                reply: { replyId },
              } = yield* members
                .ReplyToComment({ commentId: first!.commentId, text: "Thanks!" })
                .pipe(Effect.orDie);
              const sent = yield* eventually(
                members.Handling.get(first!.commentId).pipe(
                  Effect.catchTag("CommentNotFound", () => Effect.succeed(null)),
                  Effect.orDie,
                ),
                (s) => s?._tag === "Known" && s.replies[0]?.status._tag === "Sent",
              );
              assert.strictEqual(
                sent?._tag === "Known" ? sent.replies[0]?.status._tag : null,
                "Sent",
              );
              assert.deepStrictEqual(
                (yield* fake.state).sent.map((each) => [each.kind, each.key, each.text]),
                [["reply", replyId, "Thanks!"]],
              );

              // The platform takes the next one and the answer is lost: in doubt, never sent again.
              yield* fake.set({ _tag: "lose" });
              yield* members
                .ReplyToComment({ commentId: second!.commentId, text: "Welcome" })
                .pipe(Effect.orDie);
              const doubt = yield* eventually(
                members.Handling.get(second!.commentId).pipe(
                  Effect.catchTag("CommentNotFound", () => Effect.succeed(null)),
                  Effect.orDie,
                ),
                (s) => s?._tag === "Known" && s.replies[0]?.status._tag === "Unconfirmed",
              );
              assert.strictEqual(
                doubt?._tag === "Known" ? doubt.replies[0]?.status._tag : null,
                "Unconfirmed",
              );
              assert.strictEqual((yield* fake.state).sent.length, 2);
              yield* fake.set({ _tag: "answer" });
              yield* members
                .ConfirmReply({
                  commentId: second!.commentId,
                  replyId: doubt!._tag === "Known" ? doubt!.replies[0]!.replyId : replyId,
                  found: true,
                })
                .pipe(Effect.orDie);
              const settled = yield* eventually(
                members.Threads({}, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries[0]?.unanswered === 0,
              );
              assert.strictEqual(settled.entries[0]?.unanswered, 0);
              assert.strictEqual((yield* fake.state).sent.length, 2);
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "a read whose record an earlier run sent (its id reused) is kept while the thread is followed, and not once it ended",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-reused-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "mastodon", name);
              const fake = yield* FakeInbox;
              const post = `status-${name}`;
              const writtenAt = DateTime.makeUnsafe(Date.now() - 60_000);
              yield* fake.change(
                plantComments(post, [
                  {
                    platformCommentId: `c1-${name}`,
                    parentId: null,
                    author: { platformId: "person-1", handle: "@one", displayName: null },
                    fromSocialAccount: false,
                    text: "First!",
                    permalink: null,
                    writtenAt,
                  },
                ]),
              );
              const inbox = yield* InboxInternalApi.Client;
              const threadId = ThreadId.make(`target-reused-${name}`);
              const followed = yield* inbox.FollowThread(
                {
                  threadId,
                  workspaceId: ws,
                  socialAccountId: accountId,
                  postId: PostId.make(`post-${name}`),
                  platformPostId: post,
                  platform: "mastodon",
                  publishedAt: DateTime.makeUnsafe(Date.now() - 120_000),
                },
                { commandId: `follow:${threadId}` },
              );
              const now = yield* DateTime.now;
              yield* inbox
                .Due({ before: now, limit: 1_000 }, { atLeast: atLeastOf(followed.commits) })
                .pipe(Effect.orDie);
              // While this run reads, an earlier run of this sweep records, under the same id, a read put off.
              const gate = yield* InboxGate;
              const racing = InboxGate.of({
                through: (socialAccountId, call) =>
                  gate
                    .through(socialAccountId, call)
                    .pipe(
                      Effect.tap(() =>
                        socialAccountId === accountId
                          ? inbox
                              .RecordRead(
                                { threadId, result: { _tag: "PutOff" } },
                                { commandId: `read:${threadId}:${DateTime.formatIso(now)}` },
                              )
                              .pipe(Effect.orDie)
                          : Effect.void,
                      ),
                    ),
              });
              yield* sweepComments(now).pipe(Effect.provideService(InboxGate, racing));
              // Still followed: what this run wrote stays listed.
              const members = yield* world.asActor(member(ws, answerer));
              const threads = yield* eventually(
                members.Threads({}, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries[0]?.comments === 1,
              );
              assert.strictEqual(threads.entries[0]?.comments, 1);
              const threadKept = yield* inbox.Kept({ ask: { _tag: "Thread", threadId } });
              assert.isTrue(threadKept);
              // Ended, a reused record would take back what its run wrote.
              yield* inbox.EndThread({ threadId, reason: "removed" }, { consistency: "strong" });
              const endedThreadKept = yield* inbox.Kept({ ask: { _tag: "Thread", threadId } });
              assert.isFalse(endedThreadKept);
              // Messages never turned on are not kept.
              const messagesKept = yield* inbox.Kept({
                ask: { _tag: "Messages", socialAccountId: accountId },
              });
              assert.isFalse(messagesKept);
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "a sweep whose read record an earlier run sent, the thread ended since: what it wrote is taken back",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-ended-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "mastodon", name);
              const fake = yield* FakeInbox;
              const post = `status-${name}`;
              yield* fake.change(
                plantComments(post, [
                  {
                    platformCommentId: `c1-${name}`,
                    parentId: null,
                    author: { platformId: "person-1", handle: "@one", displayName: null },
                    fromSocialAccount: false,
                    text: "First!",
                    permalink: null,
                    writtenAt: DateTime.makeUnsafe(Date.now() - 60_000),
                  },
                ]),
              );
              const inbox = yield* InboxInternalApi.Client;
              const threadId = ThreadId.make(`target-ended-${name}`);
              const followed = yield* inbox.FollowThread(
                {
                  threadId,
                  workspaceId: ws,
                  socialAccountId: accountId,
                  postId: PostId.make(`post-${name}`),
                  platformPostId: post,
                  platform: "mastodon",
                  publishedAt: DateTime.makeUnsafe(Date.now() - 120_000),
                },
                { commandId: `follow:${threadId}` },
              );
              const now = yield* DateTime.now;
              yield* inbox
                .Due({ before: now, limit: 1_000 }, { atLeast: atLeastOf(followed.commits) })
                .pipe(Effect.orDie);
              // While this run reads, an earlier run of it records under the same id, and the thread ends.
              const gate = yield* InboxGate;
              const racing = InboxGate.of({
                through: (socialAccountId, call) =>
                  gate
                    .through(socialAccountId, call)
                    .pipe(
                      Effect.tap(() =>
                        socialAccountId === accountId
                          ? inbox
                              .RecordRead(
                                { threadId, result: { _tag: "PutOff" } },
                                { commandId: `read:${threadId}:${DateTime.formatIso(now)}` },
                              )
                              .pipe(
                                Effect.andThen(
                                  inbox.EndThread(
                                    { threadId, reason: "removed" },
                                    { consistency: "strong" },
                                  ),
                                ),
                                Effect.orDie,
                              )
                          : Effect.void,
                      ),
                    ),
              });
              const comments = yield* CommentStore;
              const retracted: Array<string> = [];
              const spying = CommentStore.of({
                ...comments,
                retract: (id, at) =>
                  Effect.andThen(
                    Effect.sync(() => retracted.push(id)),
                    comments.retract(id, at),
                  ),
              });
              yield* sweepComments(now).pipe(
                Effect.provideService(InboxGate, racing),
                Effect.provideService(CommentStore, spying),
              );
              assert.deepStrictEqual(retracted, [threadId]);
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "a messages sweep whose record an earlier run sent, messages turned off since: what it wrote is forgotten",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-off-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "mastodon", name);
              const fake = yield* FakeInbox;
              const owner = yield* world.asActor(member(ws, messenger, `owner-${name}`, inPerson));
              yield* owner
                .TurnOnMessages({ socialAccountId: accountId, workspaceId: ws })
                .pipe(Effect.orDie);
              yield* fake.change(
                plantConversation({
                  platformConversationId: `dm-${name}`,
                  participants: [{ platformId: "person-1", handle: "@one", displayName: null }],
                  request: false,
                  revision: "r1",
                  complete: true,
                  messages: [
                    {
                      platformMessageId: `m1-${name}`,
                      fromSocialAccount: false,
                      senderId: "person-1",
                      text: "Hello there",
                      sentAt: yield* DateTime.now,
                      files: 0,
                    },
                  ],
                  deleted: [],
                }),
              );
              const inbox = yield* InboxInternalApi.Client;
              const gate = yield* InboxGate;
              const conversations = yield* ConversationStore;
              const forgotten: Array<string> = [];
              const spying = ConversationStore.of({
                ...conversations,
                forgetSocialAccount: (id) =>
                  Effect.andThen(
                    Effect.sync(() => forgotten.push(id)),
                    conversations.forgetSocialAccount(id),
                  ),
              });
              // Swept until the account is due; on its read, an earlier run records under the same id and messages are turned off.
              const sweep = Effect.suspend(() => {
                const at = DateTime.makeUnsafe(Date.now() + 1000);
                let calls = 0;
                const racing = InboxGate.of({
                  through: (socialAccountId, call) =>
                    gate.through(socialAccountId, call).pipe(
                      Effect.tap(() => {
                        if (socialAccountId !== accountId) return Effect.void;
                        calls += 1;
                        // The first call renews the platform's subscription; the second is the read.
                        return calls !== 2
                          ? Effect.void
                          : inbox
                              .RecordMessagesRead(
                                {
                                  socialAccountId: accountId,
                                  result: { _tag: "PutOff", until: null },
                                },
                                { commandId: `messages:${accountId}:${DateTime.formatIso(at)}` },
                              )
                              .pipe(
                                Effect.andThen(
                                  owner.TurnOffMessages(
                                    { socialAccountId: accountId },
                                    { consistency: "strong" },
                                  ),
                                ),
                                Effect.orDie,
                              );
                      }),
                    ),
                });
                return sweepMessages(at).pipe(
                  Effect.provideService(InboxGate, racing),
                  Effect.provideService(ConversationStore, spying),
                  Effect.as(forgotten.length),
                );
              });
              yield* eventually(sweep, (n) => n > 0);
              assert.deepStrictEqual(forgotten, [accountId]);
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "messages are turned on in person, read, listed, answered once, nudged by a signed event",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "mastodon", name);
              const fake = yield* FakeInbox;
              const owner = yield* world.asActor(member(ws, messenger, `owner-${name}`, inPerson));
              const viaKey = yield* world.asActor(
                member(ws, messenger, `owner-${name}`, { _tag: "ApiKey", keyId: "key-synthetic" }),
              );

              const refused = yield* viaKey
                .TurnOnMessages({ socialAccountId: accountId, workspaceId: ws })
                .pipe(Effect.flip);
              assert.strictEqual(refused._tag, "PersonRequired");
              yield* owner
                .TurnOnMessages({ socialAccountId: accountId, workspaceId: ws })
                .pipe(Effect.orDie);

              const now = yield* DateTime.now;
              yield* fake.change(
                plantConversation({
                  platformConversationId: `dm-${name}`,
                  participants: [{ platformId: "person-1", handle: "@one", displayName: null }],
                  request: false,
                  revision: "r1",
                  complete: true,
                  messages: [
                    {
                      platformMessageId: `m1-${name}`,
                      fromSocialAccount: false,
                      senderId: "person-1",
                      text: "Hello there",
                      sentAt: now,
                      files: 0,
                    },
                  ],
                  deleted: [],
                }),
              );
              yield* eventually(
                Effect.suspend(() =>
                  sweepMessages(DateTime.makeUnsafe(Date.now() + 1000)).pipe(
                    Effect.andThen(fake.state),
                    Effect.map((state) => state.reads.length),
                  ),
                ),
                (n) => n > 0,
              );

              const listed = yield* eventually(
                owner.Conversations({}, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries.length === 1,
              );
              const conversationId = listed.entries[0]!.conversationId;
              assert.strictEqual(listed.entries[0]!.unread, true);
              const messages = yield* owner
                .Messages({ conversationId }, { atLeast: [] })
                .pipe(Effect.orDie);
              assert.deepStrictEqual(
                messages.entries.map((m) => m.text),
                ["Hello there"],
              );

              const {
                reply: { messageId },
              } = yield* owner
                .SendMessage({ conversationId, text: "Hi, how can we help?" })
                .pipe(Effect.orDie);
              const outbox = yield* eventually(
                owner.Outbox.get(conversationId).pipe(
                  Effect.catchTag("ConversationNotFound", () => Effect.succeed(null)),
                  Effect.orDie,
                ),
                (s) => s?._tag === "Known" && s.messages[0]?.status._tag === "Sent",
              );
              assert.strictEqual(
                outbox?._tag === "Known" ? outbox.messages[0]?.status._tag : null,
                "Sent",
              );
              assert.deepStrictEqual(
                (yield* fake.state).sent.map((each) => [each.kind, each.key]),
                [["message", messageId]],
              );

              yield* owner.MarkConversationRead({ conversationId }).pipe(Effect.orDie);
              const read = yield* eventually(
                owner.Conversations({}, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries[0]?.unread === false,
              );
              assert.strictEqual(read.entries[0]?.unread, false);

              // A signed event names the account by the platform's id: its read is brought to now.
              const directory = yield* AccountDirectory;
              yield* directory.remember("facebook", `page-${name}`, accountId);
              const body = JSON.stringify({
                object: "page",
                entry: [
                  {
                    id: `page-${name}`,
                    messaging: [{ message: { mid: `m1-${name}`, is_deleted: true } }],
                  },
                ],
              });
              const secret = Redacted.make("synthetic-meta-app-secret");
              const validSignature = yield* signedBy(
                secret,
                body,
                `sha256=${createHmac("sha256", "synthetic-meta-app-secret").update(body).digest("hex")}`,
              );
              assert.isTrue(validSignature);
              const invalidSignature = yield* signedBy(secret, body, "sha256=00");
              assert.isFalse(invalidSignature);
              const receivedAt = yield* DateTime.now;
              const accepted = yield* receiveMetaEvents(body, receivedAt);
              assert.strictEqual(accepted, 1);
              // An entry Meta sent more than a day ago, kept and sent again, causes nothing; a list of batches is read whole.
              const stale = JSON.stringify([
                {
                  object: "page",
                  entry: [{ id: `page-${name}`, time: Date.now() - 2 * 86_400_000, messaging: [] }],
                },
              ]);
              const staleReceivedAt = yield* DateTime.now;
              const staleAccepted = yield* receiveMetaEvents(stale, staleReceivedAt);
              assert.strictEqual(staleAccepted, 0);
              const after = yield* owner
                .Messages({ conversationId }, { atLeast: [] })
                .pipe(Effect.orDie);
              assert.deepStrictEqual(
                after.entries.map((m) => m.text),
                [],
              );
              // Its next read is brought to now: the view says so once it caught up.
              const nudged = yield* eventually(
                owner.Messaging.get(accountId).pipe(Effect.orDie),
                (state) =>
                  state?._tag === "On" && DateTime.toEpochMillis(state.nextReadAt) <= Date.now(),
              );
              assert.isTrue(
                nudged?._tag === "On" && DateTime.toEpochMillis(nudged.nextReadAt) <= Date.now(),
              );

              // Meta delivery and read receipts emit MessageDelivered and MessageRead with IDs & instants only.
              const receipts: Array<Parameters<typeof InboxAnnouncements.Service.announce>[0]> = [];
              const receiptBody = JSON.stringify({
                object: "page",
                entry: [
                  {
                    id: `page-${name}`,
                    messaging: [
                      {
                        sender: { id: "psid-reader-1" },
                        delivery: { mids: [`m-delivered-${name}`], watermark: 1_764_500_000_000 },
                      },
                      {
                        sender: { id: "psid-reader-1" },
                        read: { watermark: 1_764_500_001_000 },
                      },
                    ],
                  },
                ],
              });
              const receiptAt = yield* DateTime.now;
              yield* receiveMetaEvents(receiptBody, receiptAt).pipe(
                Effect.provideService(
                  InboxAnnouncements,
                  InboxAnnouncements.of({
                    announce: (fact) =>
                      Effect.sync(() => {
                        receipts.push(fact);
                      }),
                  }),
                ),
              );
              assert.isTrue(
                receipts.some(
                  (fact) =>
                    fact._tag === "MessageDelivered" && fact.messageId === `m-delivered-${name}`,
                ),
              );
              assert.isTrue(
                receipts.some(
                  (fact) =>
                    fact._tag === "MessageRead" && fact.messageId === "watermark:1764500001000",
                ),
              );

              yield* owner.TurnOffMessages({ socialAccountId: accountId }).pipe(Effect.orDie);
              const off = yield* eventually(
                owner.Conversations({}, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries.length === 0,
              );
              assert.deepStrictEqual(off.entries, []);
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "a comment is hidden through the gate where the adapter can; what an account can do says so first",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "facebook", name);
              const fake = yield* FakeInbox;
              const post = `post-${name}`;
              const writtenAt = DateTime.makeUnsafe(Date.now() - 60_000);
              yield* fake.change(
                plantComments(post, [
                  {
                    platformCommentId: `c1-${name}`,
                    parentId: null,
                    author: { platformId: "person-1", handle: "one", displayName: null },
                    fromSocialAccount: false,
                    text: "Spam!",
                    permalink: null,
                    writtenAt,
                  },
                ]),
              );
              const inbox = yield* InboxInternalApi.Client;
              const threadId = ThreadId.make(`target-${name}`);
              const followed = yield* inbox.FollowThread(
                {
                  threadId,
                  workspaceId: ws,
                  socialAccountId: accountId,
                  postId: PostId.make(`post-${name}`),
                  platformPostId: post,
                  platform: "facebook",
                  publishedAt: DateTime.makeUnsafe(Date.now() - 120_000),
                },
                { commandId: `follow:${threadId}` },
              );
              const now = yield* DateTime.now;
              yield* inbox
                .Due({ before: now, limit: 1_000 }, { atLeast: atLeastOf(followed.commits) })
                .pipe(Effect.orDie);
              yield* sweepComments(now);

              const members = yield* world.asActor(member(ws, answerer));
              const abilities = yield* members
                .Abilities({ socialAccountId: accountId })
                .pipe(Effect.orDie);
              assert.deepStrictEqual(
                [abilities.reply, abilities.hide, abilities.delete],
                ["available", "available", "available"],
              );
              const one = yield* eventually(
                members.Threads({ threadId, waiting: true }, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries.length === 1,
              );
              assert.deepStrictEqual(
                one.entries.map((row) => row.threadId),
                [threadId],
              );
              const [spam] = (yield* members
                .Comments({ threadId }, { atLeast: [] })
                .pipe(Effect.orDie)).entries;
              yield* members
                .ModerateComment({ commentId: spam!.commentId, action: "hide" })
                .pipe(Effect.orDie);
              const hidden = yield* eventually(
                members.Handling.get(spam!.commentId).pipe(
                  Effect.catchTag("CommentNotFound", () => Effect.succeed(null)),
                  Effect.orDie,
                ),
                (s) => s?._tag === "Known" && s.moderation?.status._tag === "Done",
              );
              assert.strictEqual(
                hidden?._tag === "Known" ? hidden.moderation?.action : null,
                "hide",
              );
              assert.deepStrictEqual(
                (yield* fake.state).sent
                  .filter((each) => each.kind === "moderate")
                  .map((each) => [each.key, each.text]),
                [[`c1-${name}`, "hide"]],
              );
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "reviews are listed with whether each waits, and the location's reply is withdrawn in person",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "googleBusiness", name);
              const fake = yield* FakeInbox;
              yield* fake.change(
                plantReview({
                  platformReviewId: `rv-${name}`,
                  reviewer: "A visitor",
                  stars: 5,
                  text: "Lovely place",
                  photos: 0,
                  updatedAt: DateTime.makeUnsafe(Date.now() - 60_000),
                  locationReply: "Thank you!",
                }),
              );
              const locations = yield* ReviewLocations;
              yield* locations.follow(accountId, ws, DateTime.makeUnsafe(Date.now() - 1000));
              const sweptAt = yield* DateTime.now;
              yield* sweepReviews(sweptAt);

              const owner = yield* world.asActor(member(ws, answerer, `owner-${name}`, inPerson));
              const listed = yield* owner.Reviews({}, { atLeast: [] }).pipe(Effect.orDie);
              assert.deepStrictEqual(
                listed.entries.map((row) => [row.stars, row.locationReply, row.waiting]),
                [[5, "Thank you!", false]],
              );
              const reviewId = listed.entries[0]!.reviewId;
              yield* owner.WithdrawReviewReply({ reviewId }).pipe(Effect.orDie);
              const after = yield* eventually(
                owner.Reviews({ reviewId }, { atLeast: [] }).pipe(Effect.orDie),
                (page) => page.entries[0]?.withdrawal?._tag === "Done",
              );
              assert.deepStrictEqual(
                after.entries.map((row) => [row.locationReply, row.waiting]),
                [[null, true]],
              );
              assert.deepStrictEqual(
                (yield* fake.state).sent
                  .filter((each) => each.kind === "withdraw")
                  .map((each) => each.key),
                [`rv-${name}`],
              );
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );

      it.live(
        "a review's reply whose answer was lost is settled by the next read of the location",
        () =>
          Effect.suspend(() => {
            const world = worldOf(store);
            return Effect.gen(function* () {
              const ws = WorkspaceId.make(`ws-inbox-${unique()}`);
              const name = unique();
              const accountId = yield* connect(ws, "googleBusiness", name);
              const fake = yield* FakeInbox;
              yield* fake.change(
                plantReview({
                  platformReviewId: `rv-${name}`,
                  reviewer: null,
                  stars: 4,
                  text: "Lovely place",
                  photos: 0,
                  updatedAt: DateTime.makeUnsafe(Date.now() - 60_000),
                  locationReply: null,
                }),
              );
              const locations = yield* ReviewLocations;
              yield* locations.follow(accountId, ws, DateTime.makeUnsafe(Date.now() - 1000));
              const sweptAt = yield* DateTime.now;
              yield* sweepReviews(sweptAt);

              const owner = yield* world.asActor(member(ws, answerer, `owner-${name}`, inPerson));
              const reviewId = `${accountId}/rv-${name}` as never;
              yield* fake.set({ _tag: "lose" });
              const {
                reply: { replyId },
              } = yield* owner.ReplyToReview({ reviewId, text: "Thank you!" }).pipe(Effect.orDie);
              // The call reached Google and its answer was lost: the reply is in doubt.
              const store = yield* ReviewStore;
              const doubts = yield* eventually(
                Effect.suspend(() => store.doubts(accountId)),
                (rows) => rows.length === 1,
              );
              assert.deepStrictEqual(
                doubts.map((row) => row.replyId),
                [replyId],
              );
              yield* fake.set({ _tag: "answer" });
              // The next read, begun after the doubt, finds the location's reply is its text: sent, no longer in doubt.
              const settled = yield* eventually(
                Effect.gen(function* () {
                  yield* locations.reschedule(accountId, DateTime.makeUnsafe(Date.now() - 1000));
                  yield* sweepReviews(DateTime.makeUnsafe(Date.now() + 1000));
                  return yield* store.doubts(accountId);
                }),
                (rows) => rows.length === 0,
              );
              assert.deepStrictEqual(settled, []);
              assert.strictEqual(
                (yield* fake.state).sent.filter((each) => each.key === replyId).length,
                1,
              );
            }).pipe(Effect.scoped, Effect.provide(world.layer));
          }),
        60_000,
      );
    },
  );
}
