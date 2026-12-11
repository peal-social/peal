import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { Announcements, type Fact } from "peal-domain-inbox/Announcements";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  ConversationStore,
  memoryConversationStore,
} from "peal-domain-inbox/Conversation/ConversationStore";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { receiveTelegramEvents, signedByTelegram } from "../../src/Inbox/PlatformEvents.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import {
  telegramInbox,
  telegramWebhookSecret,
} from "../../src/Platforms/Telegram/TelegramInbox.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";

// Synthetic IDs, tokens, and payloads only.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const jsonResponse = (status: number, body: unknown) => ({
  status,
  headers: { "content-type": "application/json" },
  body: encoder.encode(JSON.stringify(body)),
});

const botSecret: Secret = {
  accessToken: "123456:synthetic-bot-token",
  refreshToken: null,
  account: { id: "123456", server: null },
  lifetime: { _tag: "Lasting" },
  scopes: [],
};

describe("Telegram Bot DMs inbox adapter and webhook ingestion", () => {
  it.effect(
    "sends text, photos, documents, typing indicators, reactions, edits, deletes, and never leaks bot token in attachments",
    () =>
      Effect.gen(function* () {
        const calls: Array<{ readonly method: string; readonly rawBody: string }> = [];
        let msgId = 100;

        const http = PlatformHttp.of({
          send: (req) =>
            Effect.sync(() => {
              const op = req.url.pathname.split("/").at(-1) ?? "";
              const rawBody =
                req.body !== null && req.body.byteLength > 0 ? decoder.decode(req.body) : "";
              calls.push({ method: op, rawBody });
              if (
                op === "sendMessage" ||
                op === "sendPhoto" ||
                op === "sendVideo" ||
                op === "sendAudio" ||
                op === "sendDocument"
              ) {
                msgId += 1;
                return jsonResponse(200, {
                  ok: true,
                  result: { message_id: msgId, chat: { id: 987654, type: "private" }, date: 1 },
                });
              }
              if (op === "getFile") {
                return jsonResponse(200, {
                  ok: true,
                  result: {
                    file_id: "file-abc",
                    file_size: 4096,
                    file_path: "documents/report.pdf",
                  },
                });
              }
              return jsonResponse(200, { ok: true, result: true });
            }),
        });

        const inbox = yield* telegramInbox({
          api: "https://api.telegram.test",
          publicUrl: "https://peal.example",
          digestKey: Redacted.make("synthetic-digest-key"),
        }).pipe(Effect.provideService(PlatformHttp, http));
        const messages = inbox.messages!;
        const startedAt = yield* DateTime.now;

        const opened = yield* messages.openConversation!({
          secret: botSecret,
          participantId: "987654",
        });
        assert.strictEqual(opened.platformConversationId, "987654");

        // Send text
        const s1 = yield* messages.send({
          secret: botSecret,
          platformConversationId: "987654",
          text: "Hello from Telegram bot",
          idempotencyKey: "tg-1",
          startedAt,
        });
        assert.deepStrictEqual(s1, { _tag: "Sent", platformReplyId: "101", permalink: null });

        // Send photo with caption
        const s2 = yield* messages.send({
          secret: botSecret,
          platformConversationId: "987654",
          text: "Look at this",
          idempotencyKey: "tg-2",
          startedAt,
          attachments: [{ type: "image", url: "https://cdn.peal.example/photo.jpg" }],
        });
        assert.strictEqual(s2._tag, "Sent");

        // Send document
        const s3 = yield* messages.send({
          secret: botSecret,
          platformConversationId: "987654",
          text: "",
          idempotencyKey: "tg-3",
          startedAt,
          attachments: [{ type: "file", url: "https://cdn.peal.example/doc.pdf" }],
        });
        assert.strictEqual(s3._tag, "Sent");

        // Live actions: typing, react, edit, delete
        yield* messages.sendTyping!({
          secret: botSecret,
          platformConversationId: "987654",
          active: true,
        });
        yield* messages.react!({
          secret: botSecret,
          platformConversationId: "987654",
          platformMessageId: "101",
          action: "add",
          emoji: "🔥",
        });
        yield* messages.editMessage!({
          secret: botSecret,
          platformConversationId: "987654",
          platformMessageId: "101",
          text: "Updated reply",
        });
        yield* messages.deleteMessage!({
          secret: botSecret,
          platformConversationId: "987654",
          platformMessageId: "101",
        });

        // getAttachment returns metadata with url: null (never leaks bot token!)
        const att = yield* messages.getAttachment!({
          secret: botSecret,
          platformConversationId: "987654",
          platformMessageId: "file-abc",
          index: 0,
        });
        assert.strictEqual(att?.filename, "documents/report.pdf");
        assert.isNull(att?.url);
        assert.notInclude(JSON.stringify(att), "synthetic-bot-token");

        // follow registers webhook with per-account secret token
        yield* messages.follow!({
          secret: botSecret,
          socialAccountId: SocialAccountId.make("sa-tg-follow"),
        });

        assert.deepStrictEqual(
          calls.map((c) => c.method),
          [
            "sendMessage",
            "sendPhoto",
            "sendDocument",
            "sendChatAction",
            "setMessageReaction",
            "editMessageText",
            "deleteMessage",
            "getFile",
            "setWebhook",
          ],
        );
      }),
  );

  it.effect(
    "verifies secret token and ingests inbound Telegram webhook updates without leaking text to Peal webhooks",
    () =>
      Effect.gen(function* () {
        const ws = WorkspaceId.make("ws-tg-1");
        const sa = SocialAccountId.make("sa-tg-1");
        const digestKey = Redacted.make("synthetic-digest-key");
        const expectedToken = yield* telegramWebhookSecret(digestKey, sa);
        assert.isTrue(signedByTelegram(expectedToken, expectedToken));
        assert.isFalse(signedByTelegram(expectedToken, "wrong-token"));

        const { layer: storeLayer } = memoryConversationStore();
        const facts: Array<Fact> = [];
        const deps = Layer.mergeAll(
          storeLayer,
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
                  platform: "telegram" as const,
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
          const updateBody = JSON.stringify({
            update_id: 9001,
            message: {
              message_id: 55,
              date: 1_796_472_000,
              chat: { id: 424242, type: "private", username: "synthetic_user" },
              from: { id: 424242, is_bot: false, username: "synthetic_user", first_name: "Sam" },
              text: "Private telegram message body",
              photo: [{ file_id: "tg-photo-1", file_size: 1234 }],
            },
          });

          const count = yield* receiveTelegramEvents(sa, updateBody, now);
          assert.strictEqual(count, 1);

          const convId = ConversationId.make(`${sa}/424242`);
          const fact = yield* store.facts(convId);
          assert.isTrue(Option.isSome(fact));
          if (Option.isSome(fact)) {
            assert.strictEqual(fact.value.platform, "telegram");
            assert.strictEqual(fact.value.participants[0]?.handle, "@synthetic_user");
          }
          const storedMsg = yield* store.message(convId, "55");
          assert.isTrue(Option.isSome(storedMsg));
          if (Option.isSome(storedMsg)) {
            assert.strictEqual(
              storedMsg.value.attachments?.[0]?.platformAttachmentId,
              "tg-photo-1",
            );
          }

          assert.strictEqual(facts.length, 1);
          assert.strictEqual(facts[0]?._tag, "MessageReceived");
          assert.notInclude(JSON.stringify(facts), "Private telegram message body");
        }).pipe(Effect.provide(deps));
      }),
  );
});
