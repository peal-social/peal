import { createHmac } from "node:crypto";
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
import { AccountDirectory } from "../../src/Inbox/AccountDirectory.ts";
import { receiveSlackEvents, signedBySlack } from "../../src/Inbox/PlatformEvents.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { parseSlackTarget, slackInbox } from "../../src/Platforms/Slack/SlackInbox.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";

// Synthetic IDs, tokens, and payloads only.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const jsonAnswer = (status: number, body: unknown) => ({
  status,
  headers: { "content-type": "application/json" },
  body: encoder.encode(JSON.stringify(body)),
});

const slackSecret: Secret = {
  accessToken: "xoxb-synthetic-slack-bot-token",
  refreshToken: null,
  account: { id: "T12345/C12345", server: null },
  lifetime: { _tag: "Lasting" },
  scopes: ["chat:write", "im:read", "im:history", "im:write", "files:write", "reactions:write"],
};

describe("Slack DMs & bot mentions inbox adapter and Events API", () => {
  it.effect(
    "reads IMs, opens conversations, sends DMs and threaded replies, uploads files, reacts, edits, deletes, and handles missing_scope",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(parseSlackTarget("D12345"), {
          channel: "D12345",
          threadTs: undefined,
        });
        assert.deepStrictEqual(parseSlackTarget("C12345:1700000000.000100"), {
          channel: "C12345",
          threadTs: "1700000000.000100",
        });

        const calls: Array<{ readonly path: string; readonly rawBody: string }> = [];
        let missingScope = false;

        const http = PlatformHttp.of({
          send: (req) =>
            Effect.sync(() => {
              const rawBody =
                req.body !== null && req.body.byteLength > 0 ? decoder.decode(req.body) : "";
              calls.push({ path: req.url.pathname, rawBody });

              if (req.url.origin === "https://cdn.peal.example") {
                return {
                  status: 200,
                  headers: { "content-type": "application/pdf" },
                  body: encoder.encode("synthetic-pdf-bytes"),
                };
              }
              if (req.url.origin === "https://uploads.slack.test") {
                return { status: 200, headers: {}, body: new Uint8Array() };
              }
              if (req.url.pathname.endsWith("/conversations.list")) {
                if (missingScope) {
                  return jsonAnswer(200, { ok: false, error: "missing_scope" });
                }
                return jsonAnswer(200, {
                  ok: true,
                  channels: [{ id: "D999", user: "U42", is_im: true }],
                });
              }
              if (
                req.url.pathname.endsWith("/conversations.history") ||
                req.url.pathname.endsWith("/conversations.replies")
              ) {
                return jsonAnswer(200, {
                  ok: true,
                  messages: [
                    {
                      ts: "1796472000.000100",
                      user: "U42",
                      text: "Hello Slack bot",
                      files: [
                        {
                          id: "F100",
                          name: "spec.pdf",
                          mimetype: "application/pdf",
                          size: 2048,
                        },
                      ],
                    },
                    {
                      ts: "1796472060.000200",
                      bot_id: "B777",
                      text: "Reply in thread",
                    },
                  ],
                });
              }
              if (req.url.pathname.endsWith("/users.info")) {
                return jsonAnswer(200, {
                  ok: true,
                  user: {
                    id: "U42",
                    name: "synthetic_member",
                    real_name: "Synthetic Member",
                  },
                });
              }
              if (req.url.pathname.endsWith("/conversations.open")) {
                return jsonAnswer(200, {
                  ok: true,
                  channel: { id: "D999" },
                });
              }
              if (req.url.pathname.endsWith("/chat.postMessage")) {
                return jsonAnswer(200, {
                  ok: true,
                  channel: "C12345",
                  ts: "1796472060.000200",
                });
              }
              if (req.url.pathname.endsWith("/files.getUploadURLExternal")) {
                return jsonAnswer(200, {
                  ok: true,
                  upload_url: "https://uploads.slack.test/upload/v1/ticket-1",
                  file_id: "F555",
                });
              }
              if (req.url.pathname.endsWith("/files.completeUploadExternal")) {
                return jsonAnswer(200, {
                  ok: true,
                  files: [{ id: "F555" }],
                });
              }
              if (
                req.url.pathname.endsWith("/chat.update") ||
                req.url.pathname.endsWith("/chat.delete")
              ) {
                return jsonAnswer(200, {
                  ok: true,
                  channel: "D999",
                  ts: "1796472060.000200",
                });
              }
              return jsonAnswer(200, { ok: true });
            }),
        });

        const adapter = yield* slackInbox({
          api: "https://slack.test/api",
          uploads: "https://uploads.slack.test",
        }).pipe(Effect.provideService(PlatformHttp, http));
        const messages = adapter.messages!;
        const startedAt = DateTime.makeUnsafe("2026-12-05T12:00:30Z");

        // 1. Read IMs with file metadata (url: null for privacy/auth)
        const read = yield* messages.read({ secret: slackSecret, revisions: new Map() });
        assert.strictEqual(read._tag, "Read");
        if (read._tag === "Read") {
          assert.strictEqual(read.conversations.length, 1);
          assert.strictEqual(read.conversations[0]?.platformConversationId, "D999");
          assert.strictEqual(read.conversations[0]?.participants[0]?.handle, "@synthetic_member");
          assert.strictEqual(
            read.conversations[0]?.messages[0]?.attachments?.[0]?.platformAttachmentId,
            "F100",
          );
          assert.isNull(read.conversations[0]?.messages[0]?.attachments?.[0]?.url);
        }

        // 2. missing_scope -> Ungranted
        missingScope = true;
        const ungranted = yield* messages.read({ secret: slackSecret, revisions: new Map() });
        assert.strictEqual(ungranted._tag, "Ungranted");
        missingScope = false;

        // 3. Open conversation with Slack user ID
        const opened = yield* messages.openConversation!({
          secret: slackSecret,
          participantId: "U42",
        });
        assert.strictEqual(opened.platformConversationId, "D999");
        assert.strictEqual(opened.participant.handle, "@synthetic_member");

        // 4. Send threaded reply (`channel:threadTs`)
        const sentThread = yield* messages.send({
          secret: slackSecret,
          platformConversationId: "C12345:1796472000.000100",
          text: "Reply in thread",
          idempotencyKey: "slack-1",
          startedAt,
        });
        assert.deepStrictEqual(sentThread, {
          _tag: "Sent",
          platformReplyId: "1796472060.000200",
          permalink: null,
        });
        assert.isTrue(
          calls.some(
            (c) => c.path.endsWith("/chat.postMessage") && c.rawBody.includes("1796472000.000100"),
          ),
        );

        // 5. Send file attachment via getUploadURLExternal + completeUploadExternal
        const sentFile = yield* messages.send({
          secret: slackSecret,
          platformConversationId: "D999",
          text: "Attached report",
          idempotencyKey: "slack-2",
          startedAt,
          attachments: [
            {
              type: "file",
              url: "https://cdn.peal.example/report.pdf",
              mimeType: "application/pdf",
              filename: "report.pdf",
            },
          ],
        });
        assert.deepStrictEqual(sentFile, {
          _tag: "Sent",
          platformReplyId: "F555",
          permalink: null,
        });

        // 6. Find recovers lost reply in thread
        const found = yield* messages.find({
          secret: slackSecret,
          platformConversationId: "C12345:1796472000.000100",
          text: "Reply in thread",
          idempotencyKey: "slack-1",
          startedAt,
        });
        assert.deepStrictEqual(found, {
          _tag: "Sent",
          platformReplyId: "1796472060.000200",
          permalink: null,
        });

        // 7. Reactions, edit, delete
        yield* messages.react!({
          secret: slackSecret,
          platformConversationId: "D999",
          platformMessageId: "1796472060.000200",
          action: "add",
          emoji: ":rocket:",
        });
        yield* messages.editMessage!({
          secret: slackSecret,
          platformConversationId: "D999",
          platformMessageId: "1796472060.000200",
          text: "Updated Slack reply",
        });
        yield* messages.deleteMessage!({
          secret: slackSecret,
          platformConversationId: "D999",
          platformMessageId: "1796472060.000200",
        });

        assert.isTrue(calls.some((c) => c.path.endsWith("/reactions.add")));
        assert.isTrue(calls.some((c) => c.path.endsWith("/chat.update")));
        assert.isTrue(calls.some((c) => c.path.endsWith("/chat.delete")));
      }),
  );

  it.effect(
    "verifies X-Slack-Signature with replay window and ingests IM and app_mention events without leaking text to Peal webhooks",
    () =>
      Effect.gen(function* () {
        const now = DateTime.makeUnsafe("2026-12-05T12:00:00Z");
        const ts = String(Math.floor(DateTime.toEpochMillis(now) / 1000));
        const secret = Redacted.make("synthetic-slack-signing-secret");
        const sampleBody = JSON.stringify({
          type: "event_callback",
          team_id: "T12345",
          event_id: "Ev100",
          event: {
            type: "app_mention",
            channel: "C12345",
            user: "U42",
            text: "<@U_BOT> Confidential Slack question",
            ts: "1796472000.000100",
          },
        });
        const sig = `v0=${createHmac("sha256", Redacted.value(secret)).update(`v0:${ts}:${sampleBody}`).digest("hex")}`;
        assert.isTrue(yield* signedBySlack(secret, ts, sampleBody, sig, now));
        assert.isFalse(yield* signedBySlack(secret, ts, sampleBody, "v0=bad", now));
        assert.isFalse(
          yield* signedBySlack(secret, String(Number(ts) - 600), sampleBody, sig, now),
        );

        const ws = WorkspaceId.make("ws-slack-1");
        const sa = SocialAccountId.make("sa-slack-1");
        const { layer: storeLayer } = memoryConversationStore();
        const facts: Array<Fact> = [];

        const deps = Layer.mergeAll(
          storeLayer,
          Layer.succeed(
            AccountDirectory,
            AccountDirectory.of({
              of: (platform, platformAccountId) =>
                Effect.succeed(
                  platform === "slack" && platformAccountId === "T12345/C12345" ? [sa] : [],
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
                  platform: "slack" as const,
                  login: null,
                  disabled: false,
                  reconnectNeeded: false,
                }),
            },
          } as unknown as typeof SocialAccountsInternalApi.Client.Service),
        );

        yield* Effect.gen(function* () {
          const store = yield* ConversationStore;
          const count = yield* receiveSlackEvents(sampleBody, now);
          assert.strictEqual(count, 1);

          // Bot self-message is ignored
          const botSelf = JSON.stringify({
            type: "event_callback",
            team_id: "T12345",
            event_id: "Ev101",
            event: {
              type: "message",
              channel: "D999",
              channel_type: "im",
              bot_id: "B777",
              text: "Bot echo",
              ts: "1796472005.000100",
            },
          });
          assert.strictEqual(yield* receiveSlackEvents(botSelf, now), 0);

          const convId = ConversationId.make(`${sa}/C12345:1796472000.000100`);
          const fact = yield* store.facts(convId);
          assert.isTrue(Option.isSome(fact));
          if (Option.isSome(fact)) {
            assert.strictEqual(fact.value.platform, "slack");
            assert.strictEqual(fact.value.platformConversationId, "C12345:1796472000.000100");
          }

          assert.strictEqual(facts.length, 1);
          assert.strictEqual(facts[0]?._tag, "MessageReceived");
          assert.notInclude(JSON.stringify(facts), "Confidential Slack question");
        }).pipe(Effect.provide(deps));
      }),
  );
});
