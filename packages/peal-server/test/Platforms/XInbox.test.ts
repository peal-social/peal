import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { memoryCommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  ConversationStore,
  memoryConversationStore,
} from "peal-domain-inbox/Conversation/ConversationStore";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import { Gate } from "peal-domain-inbox/Gate.external";
import { memoryReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import { memoryThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccountDirectory } from "../../src/Inbox/AccountDirectory.ts";
import { GateLive, InboxGate } from "../../src/Inbox/GateLive.ts";
import { InboxMeter } from "../../src/Inbox/InboxMeter.ts";
import { InboxRefused } from "../../src/Inbox/InboxPlatforms.ts";
import { InboxReader } from "../../src/Inbox/InboxReader.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { xInbox } from "../../src/Platforms/X/XInbox.ts";
import type { XSettings } from "../../src/Platforms/X/XSettings.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";

// Synthetic IDs, tokens, and payloads only.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const jsonAnswer = (status: number, body: unknown) => ({
  status,
  headers: { "content-type": "application/json" },
  body: encoder.encode(JSON.stringify(body)),
});

const xSecret: Secret = {
  accessToken: "synthetic-x-token",
  refreshToken: null,
  account: { id: "1001", server: null },
  lifetime: { _tag: "Lasting" },
  scopes: ["tweet.read", "tweet.write", "users.read", "dm.read", "dm.write"],
};

const xTestSettings: XSettings = {
  client: {
    clientId: "synthetic-x-client",
    clientSecret: Redacted.make("synthetic-x-secret"),
  },
  authorization: new URL("https://x.test/oauth2/authorize"),
  api: new URL("https://api.x.test"),
  processingPoll: Duration.seconds(1),
  processingPolls: 2,
};

describe("X Direct Messages inbox adapter and xApi metering", () => {
  it.effect(
    "reads DM events with media, opens conversations, sends text and image DMs, looks up lost sends, and deletes DMs",
    () =>
      Effect.gen(function* () {
        const calls: Array<{
          readonly method: string;
          readonly path: string;
          readonly body: string;
        }> = [];
        let forbiddenRead = false;

        const http = PlatformHttp.of({
          send: (req) =>
            Effect.sync(() => {
              const body =
                req.body !== null && req.body.byteLength > 0 ? decoder.decode(req.body) : "";
              calls.push({ method: req.method, path: req.url.pathname, body });

              if (req.url.origin === "https://cdn.peal.example") {
                return {
                  status: 200,
                  headers: { "content-type": "image/png" },
                  body: new Uint8Array([137, 80, 78, 71]),
                };
              }
              if (req.method === "GET" && req.url.pathname === "/2/dm_events") {
                if (forbiddenRead) {
                  return jsonAnswer(403, {
                    title: "Forbidden",
                    type: "https://api.x.com/2/problems/forbidden",
                  });
                }
                return jsonAnswer(200, {
                  data: [
                    {
                      id: "evt-2",
                      event_type: "MessageCreate",
                      dm_conversation_id: "1001-2002",
                      sender_id: "2002",
                      participant_ids: ["1001", "2002"],
                      created_at: "2026-12-05T12:00:00Z",
                      text: "Hello &amp; welcome",
                      attachments: { media_keys: ["3_999"] },
                    },
                  ],
                  includes: {
                    users: [{ id: "2002", username: "synthetic_peer", name: "Synthetic Peer" }],
                    media: [
                      {
                        media_key: "3_999",
                        type: "photo",
                        url: "https://pbs.x.test/media/synthetic.jpg",
                      },
                    ],
                  },
                  meta: { result_count: 1 },
                });
              }
              if (
                req.method === "GET" &&
                req.url.pathname === "/2/users/by/username/synthetic_peer"
              ) {
                return jsonAnswer(200, {
                  data: { id: "2002", username: "synthetic_peer", name: "Synthetic Peer" },
                });
              }
              if (req.method === "POST" && req.url.pathname === "/2/media/upload") {
                return jsonAnswer(200, { data: { id: "media-777" } });
              }
              if (
                req.method === "POST" &&
                req.url.pathname === "/2/dm_conversations/1001-2002/messages"
              ) {
                return jsonAnswer(200, {
                  data: { dm_conversation_id: "1001-2002", dm_event_id: "evt-3" },
                });
              }
              if (
                req.method === "POST" &&
                req.url.pathname === "/2/dm_conversations/with/2002/messages"
              ) {
                return jsonAnswer(200, {
                  data: { dm_conversation_id: "1001-2002", dm_event_id: "evt-4" },
                });
              }
              if (
                req.method === "GET" &&
                req.url.pathname === "/2/dm_conversations/1001-2002/dm_events"
              ) {
                return jsonAnswer(200, {
                  data: [
                    {
                      id: "evt-3",
                      event_type: "MessageCreate",
                      dm_conversation_id: "1001-2002",
                      sender_id: "1001",
                      created_at: "2026-12-05T12:01:00Z",
                      text: "Reply with image",
                    },
                  ],
                  meta: { result_count: 1 },
                });
              }
              if (req.method === "DELETE" && req.url.pathname === "/2/dm_events/evt-3") {
                return jsonAnswer(200, { data: { deleted: true } });
              }
              return jsonAnswer(404, { title: "Not Found" });
            }),
        });

        const adapter = yield* xInbox(xTestSettings).pipe(
          Effect.provideService(PlatformHttp, http),
        );
        const messages = adapter.messages!;

        // 1. Read DMs
        const read = yield* messages.read({ secret: xSecret, revisions: new Map() });
        assert.strictEqual(read._tag, "Read");
        if (read._tag === "Read") {
          assert.strictEqual(read.conversations.length, 1);
          assert.strictEqual(read.conversations[0]?.platformConversationId, "1001-2002");
          assert.strictEqual(read.conversations[0]?.participants[0]?.handle, "@synthetic_peer");
          assert.strictEqual(read.conversations[0]?.messages[0]?.text, "Hello & welcome");
          assert.strictEqual(
            read.conversations[0]?.messages[0]?.attachments?.[0]?.platformAttachmentId,
            "3_999",
          );
        }

        // 2. 403 maps cleanly to Ungranted
        forbiddenRead = true;
        const ungranted = yield* messages.read({ secret: xSecret, revisions: new Map() });
        assert.strictEqual(ungranted._tag, "Ungranted");
        forbiddenRead = false;

        // 3. Open conversation by username
        const opened = yield* messages.openConversation!({
          secret: xSecret,
          participantUsername: "@synthetic_peer",
        });
        assert.strictEqual(opened.platformConversationId, "with:2002");
        assert.strictEqual(opened.participant.handle, "@synthetic_peer");

        // 4. Send image DM to existing conversation
        const startedAt = DateTime.makeUnsafe("2026-12-05T12:00:30Z");
        const sent = yield* messages.send({
          secret: xSecret,
          platformConversationId: "1001-2002",
          text: "Reply with image",
          idempotencyKey: "x-dm-1",
          startedAt,
          attachments: [{ type: "image", url: "https://cdn.peal.example/photo.png" }],
        });
        assert.deepStrictEqual(sent, { _tag: "Sent", platformReplyId: "evt-3", permalink: null });

        // 5. Send outbound DM to `with:<participantId>`
        const sentOutbound = yield* messages.send({
          secret: xSecret,
          platformConversationId: opened.platformConversationId,
          text: "Outbound opener",
          idempotencyKey: "x-dm-2",
          startedAt,
        });
        assert.deepStrictEqual(sentOutbound, {
          _tag: "Sent",
          platformReplyId: "evt-4",
          permalink: null,
        });

        // 6. Find recovers lost answer without sending twice
        const found = yield* messages.find({
          secret: xSecret,
          platformConversationId: "1001-2002",
          text: "Reply with image",
          idempotencyKey: "x-dm-1",
          startedAt,
        });
        assert.deepStrictEqual(found, { _tag: "Sent", platformReplyId: "evt-3", permalink: null });

        // 7. Delete DM event
        yield* messages.deleteMessage!({
          secret: xSecret,
          platformConversationId: "1001-2002",
          platformMessageId: "evt-3",
        });

        assert.isTrue(
          calls.some((c) => c.path === "/2/media/upload" && c.body.includes("dm_image")),
        );
        assert.isTrue(
          calls.some(
            (c) =>
              c.path === "/2/dm_conversations/1001-2002/messages" && c.body.includes("media-777"),
          ),
        );
      }),
  );

  it.effect(
    "claims xApi via InboxMeter on X DM send, blocks when ceiling is reached, and refunds xApi on send failure",
    () =>
      Effect.gen(function* () {
        const ws = WorkspaceId.make("ws-x-meter");
        const sa = SocialAccountId.make("sa-x-meter");
        const convId = ConversationId.make(`${sa}/1001-2002`);
        const now = DateTime.makeUnsafe("2026-12-05T12:00:00Z");

        const claimedIds: Array<string> = [];
        const refundedIds: Array<string> = [];
        let refuseMeter = false;
        let failSend = false;
        let sendCalls = 0;

        const { layer: convStoreLayer } = memoryConversationStore();

        const deps = Layer.mergeAll(
          convStoreLayer,
          memoryCommentStore().layer,
          memoryThreadIndex(),
          memoryReviewStore().layer,
          Layer.succeed(
            AccountDirectory,
            AccountDirectory.of({ of: () => Effect.succeed([]), remember: () => Effect.void }),
          ),
          Layer.succeed(
            InboxReader,
            InboxReader.of({
              comment: () => Effect.succeed({ workspaceId: ws, socialAccountId: sa, items: [] }),
              thread: () =>
                Effect.succeed({
                  workspaceId: ws,
                  socialAccountId: sa,
                  platformPostId: null,
                  items: [],
                }),
              review: () => Effect.succeed({ workspaceId: ws, socialAccountId: sa, items: [] }),
              conversation: () =>
                Effect.succeed({
                  workspaceId: ws,
                  socialAccountId: sa,
                  items: [
                    { id: "msg-ok", text: "Hello X", pending: true, humanAgent: false },
                    { id: "msg-fail", text: "Will fail", pending: true, humanAgent: false },
                    { id: "msg-capped", text: "Over ceiling", pending: true, humanAgent: false },
                  ],
                }),
              messagesSwitch: () => Effect.succeed({ _tag: "On" as const, workspaceId: ws }),
              applications: () => Effect.succeed([]),
              internal: Effect.die("unused"),
              fill: () => Effect.void,
            }),
          ),
          Layer.succeed(
            InboxMeter,
            InboxMeter.of({
              claim: ({ readId }) =>
                Effect.sync(() => {
                  if (refuseMeter) return "refused" as const;
                  claimedIds.push(readId);
                  return { metered: true };
                }),
              giveBack: ({ readId }, claimed) =>
                Effect.sync(() => {
                  if (claimed.metered) refundedIds.push(readId);
                }),
            }),
          ),
          Layer.succeed(
            InboxGate,
            InboxGate.of({
              through: (_accountId, call) =>
                call({
                  workspaceId: ws,
                  platform: "x",
                  secret: xSecret,
                  adapter: {
                    messages: {
                      read: () =>
                        Effect.succeed({
                          _tag: "Read" as const,
                          listedWhole: false,
                          conversations: [],
                        }),
                      send: () => {
                        sendCalls += 1;
                        if (failSend) {
                          return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
                        }
                        return Effect.succeed({
                          _tag: "Sent" as const,
                          platformReplyId: "evt-ok",
                          permalink: null,
                        });
                      },
                      find: () =>
                        Effect.succeed({ _tag: "Unconfirmed" as const, reason: "noResponse" }),
                    },
                  },
                }),
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const convStore = yield* ConversationStore;
          yield* convStore.upsertOutbound({
            conversationId: convId,
            workspaceId: ws,
            socialAccountId: sa,
            platform: "x",
            platformConversationId: "1001-2002",
            participants: [{ platformId: "2002", handle: "@synthetic_peer", displayName: null }],
            at: now,
          });
          const gate = yield* Gate;

          // 1. Successful X DM send keeps xApi claim
          const ok = yield* gate.sendMessage({
            socialAccountId: sa,
            conversationId: convId,
            messageId: MessageId.make("msg-ok"),
            startedAt: now,
          });
          assert.strictEqual(ok._tag, "Sent");
          assert.deepStrictEqual(claimedIds, ["dm-send:msg-ok"]);
          assert.deepStrictEqual(refundedIds, []);

          // 2. Failed X DM send refunds xApi claim
          failSend = true;
          const failed = yield* gate
            .sendMessage({
              socialAccountId: sa,
              conversationId: convId,
              messageId: MessageId.make("msg-fail"),
              startedAt: now,
            })
            .pipe(Effect.result);
          assert.strictEqual(failed._tag, "Failure");
          assert.deepStrictEqual(claimedIds, ["dm-send:msg-ok", "dm-send:msg-fail"]);
          assert.deepStrictEqual(refundedIds, ["dm-send:msg-fail"]);
          failSend = false;

          // 3. Exhausted xApi meter refuses before calling X
          refuseMeter = true;
          const callsBefore = sendCalls;
          const capped = yield* gate
            .sendMessage({
              socialAccountId: sa,
              conversationId: convId,
              messageId: MessageId.make("msg-capped"),
              startedAt: now,
            })
            .pipe(Effect.result);
          assert.strictEqual(capped._tag, "Failure");
          if (capped._tag === "Failure") {
            assert.strictEqual(capped.failure.reason, "rateLimited");
          }
          assert.strictEqual(sendCalls, callsBefore);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(GateLive.pipe(Layer.provideMerge(deps)), RuntimeContext.phantom),
          ),
        );
      }),
  );
});
