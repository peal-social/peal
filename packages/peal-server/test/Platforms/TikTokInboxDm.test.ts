import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Announcements, type Fact } from "peal-domain-inbox/Announcements";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  ConversationStore,
  memoryConversationStore,
} from "peal-domain-inbox/Conversation/ConversationStore";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AccountDirectory } from "../../src/Inbox/AccountDirectory.ts";
import { receiveTikTokDmEvents } from "../../src/Inbox/PlatformEvents.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { tiktokInbox } from "../../src/Platforms/TikTok/TikTokInbox.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";

// Synthetic IDs, tokens, and payloads only.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const jsonAnswer = (status: number, body: unknown) => ({
  status,
  headers: { "content-type": "application/json" },
  body: encoder.encode(JSON.stringify(body)),
});

const tiktokSecret: Secret = {
  accessToken: "synthetic-tiktok-token",
  refreshToken: null,
  account: { id: "biz-tt-100", server: null },
  lifetime: { _tag: "Lasting" },
  scopes: ["user.info.basic"],
};

describe("TikTok Business DMs inbox adapter and webhook ingestion", () => {
  it.effect(
    "reads conversations, sends text and image DMs, handles 403 ungranted, and recovers lost sends",
    () =>
      Effect.gen(function* () {
        const calls: Array<{ readonly path: string; readonly body: string }> = [];
        let ungranted = false;

        const http = PlatformHttp.of({
          send: (req) =>
            Effect.sync(() => {
              const body =
                req.body !== null && req.body.byteLength > 0 ? decoder.decode(req.body) : "";
              calls.push({ path: req.url.pathname, body });

              if (req.url.pathname.endsWith("/business/message/conversation/list/")) {
                if (ungranted) {
                  return jsonAnswer(200, { code: 40300, message: "No permission" });
                }
                return jsonAnswer(200, {
                  code: 0,
                  data: {
                    has_more: false,
                    conversations: [
                      {
                        conversation_id: "conv-tt-1",
                        participant_id: "user-tt-42",
                        participant_username: "synthetic_tt_user",
                        participant_display_name: "Synthetic TikTok User",
                        updated_time: 1_796_472_000,
                      },
                    ],
                  },
                });
              }
              if (req.url.pathname.endsWith("/business/message/list/")) {
                return jsonAnswer(200, {
                  code: 0,
                  data: {
                    messages: [
                      {
                        message_id: "tt-msg-1",
                        sender_id: "user-tt-42",
                        sender_type: "USER",
                        message_type: "TEXT",
                        text: { body: "Hi from TikTok!" },
                        create_time: 1_796_472_000,
                      },
                      {
                        message_id: "tt-msg-2",
                        sender_id: "biz-tt-100",
                        sender_type: "BUSINESS",
                        message_type: "TEXT",
                        text: { body: "Hello back!" },
                        create_time: 1_796_472_060,
                      },
                    ],
                  },
                });
              }
              if (req.url.pathname.endsWith("/business/message/media/upload/")) {
                return jsonAnswer(200, {
                  code: 0,
                  data: { media_id: "tt-media-99" },
                });
              }
              if (req.url.pathname.endsWith("/business/message/send/")) {
                const parsed = JSON.parse(body) as { readonly message_type?: string };
                return jsonAnswer(200, {
                  code: 0,
                  data: {
                    message_id: parsed.message_type === "IMAGE" ? "tt-msg-img" : "tt-msg-2",
                  },
                });
              }
              return jsonAnswer(404, { code: 40404 });
            }),
        });

        const adapter = yield* tiktokInbox({
          apiBaseUrl: "https://business-api.tiktok.test/open_api/v1.3",
        }).pipe(Effect.provideService(PlatformHttp, http));
        const messages = adapter.messages!;

        // 1. Read DMs
        const read = yield* messages.read({ secret: tiktokSecret, revisions: new Map() });
        assert.strictEqual(read._tag, "Read");
        if (read._tag === "Read") {
          assert.strictEqual(read.conversations.length, 1);
          assert.strictEqual(read.conversations[0]?.platformConversationId, "conv-tt-1");
          assert.strictEqual(read.conversations[0]?.participants[0]?.handle, "@synthetic_tt_user");
          assert.strictEqual(read.conversations[0]?.messages.length, 2);
        }

        // 2. Unapproved Business Messaging permission -> Ungranted
        ungranted = true;
        const denied = yield* messages.read({ secret: tiktokSecret, revisions: new Map() });
        assert.strictEqual(denied._tag, "Ungranted");
        ungranted = false;

        // 3. Send text DM
        const startedAt = DateTime.makeUnsafe("2026-12-05T12:00:30Z");
        const sentText = yield* messages.send({
          secret: tiktokSecret,
          platformConversationId: "conv-tt-1",
          text: "Hello back!",
          idempotencyKey: "tt-dm-1",
          startedAt,
        });
        assert.deepStrictEqual(sentText, {
          _tag: "Sent",
          platformReplyId: "tt-msg-2",
          permalink: null,
        });

        // 4. Send image DM (uploads media first, then sends IMAGE message)
        const sentImg = yield* messages.send({
          secret: tiktokSecret,
          platformConversationId: "conv-tt-1",
          text: "",
          idempotencyKey: "tt-dm-2",
          startedAt,
          attachments: [{ type: "image", url: "https://cdn.peal.example/tt-photo.jpg" }],
        });
        assert.deepStrictEqual(sentImg, {
          _tag: "Sent",
          platformReplyId: "tt-msg-img",
          permalink: null,
        });
        assert.isTrue(calls.some((c) => c.path.endsWith("/business/message/media/upload/")));
        assert.isTrue(
          calls.some(
            (c) => c.path.endsWith("/business/message/send/") && c.body.includes("tt-media-99"),
          ),
        );

        // 5. Find recovers lost answer without duplicate send
        const found = yield* messages.find({
          secret: tiktokSecret,
          platformConversationId: "conv-tt-1",
          text: "Hello back!",
          idempotencyKey: "tt-dm-1",
          startedAt,
        });
        assert.deepStrictEqual(found, {
          _tag: "Sent",
          platformReplyId: "tt-msg-2",
          permalink: null,
        });
      }),
  );

  it.effect(
    "ingests signed TikTok DM webhook events into ConversationStore without leaking message text to Peal webhooks",
    () =>
      Effect.gen(function* () {
        const ws = WorkspaceId.make("ws-tt-dm");
        const sa = SocialAccountId.make("sa-tt-dm");
        const { layer: convStoreLayer } = memoryConversationStore();
        const facts: Array<Fact> = [];

        const deps = Layer.mergeAll(
          convStoreLayer,
          Layer.succeed(
            AccountDirectory,
            AccountDirectory.of({
              of: (platform, platformAccountId) =>
                Effect.succeed(
                  platform === "tiktok" && platformAccountId === "biz-tt-100" ? [sa] : [],
                ),
              remember: () => Effect.void,
            }),
          ),
          Layer.succeed(
            Announcements,
            Announcements.of({
              announce: (fact) =>
                Effect.sync(() => {
                  facts.push(fact);
                }),
            }),
          ),
          Layer.succeed(SocialAccountsInternalApi.Client, {
            Access: {
              get: () =>
                Effect.succeed({
                  _tag: "Connected" as const,
                  workspaceId: ws,
                  platform: "tiktok" as const,
                  login: null,
                  disabled: false,
                  reconnectNeeded: false,
                }),
            },
          } as unknown as typeof SocialAccountsInternalApi.Client.Service),
        );

        yield* Effect.gen(function* () {
          const store = yield* ConversationStore;
          const now = DateTime.makeUnsafe("2026-12-05T12:00:00Z");
          const body = JSON.stringify({
            event: "im_receive_msg",
            business_id: "biz-tt-100",
            create_time: Math.floor(DateTime.toEpochMillis(now) / 1000),
            content: JSON.stringify({
              conversation_id: "conv-tt-webhook",
              message_id: "tt-wh-1",
              sender_id: "user-tt-77",
              sender_username: "synthetic_sender",
              text: { body: "Confidential TikTok DM content" },
            }),
          });

          const count = yield* receiveTikTokDmEvents(body, now);
          assert.strictEqual(count, 1);

          const convId = ConversationId.make(`${sa}/conv-tt-webhook`);
          const fact = yield* store.facts(convId);
          assert.isTrue(Option.isSome(fact));
          if (Option.isSome(fact)) {
            assert.strictEqual(fact.value.platform, "tiktok");
            assert.strictEqual(fact.value.participants[0]?.handle, "@synthetic_sender");
            assert.strictEqual(fact.value.outboundSinceLastInbound, 0);
          }

          assert.strictEqual(facts.length, 1);
          assert.strictEqual(facts[0]?._tag, "MessageReceived");
          assert.notInclude(JSON.stringify(facts), "Confidential TikTok DM content");
        }).pipe(Effect.provide(deps));
      }),
  );
});
