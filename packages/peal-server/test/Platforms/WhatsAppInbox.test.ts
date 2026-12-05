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
import { AccountDirectory, MemoryAccountDirectory } from "../../src/Inbox/AccountDirectory.ts";
import { receiveWhatsAppEvents } from "../../src/Inbox/PlatformEvents.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { whatsappAdapter } from "../../src/Platforms/WhatsApp/WhatsAppAdapter.ts";
import { whatsappInbox } from "../../src/Platforms/WhatsApp/WhatsAppInbox.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";

// Synthetic IDs, phone numbers, and payloads only.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const jsonResponse = (status: number, body: unknown) => ({
  status,
  headers: { "content-type": "application/json" },
  body: encoder.encode(JSON.stringify(body)),
});

const waSecret: Secret = {
  accessToken: "synthetic-wa-token",
  refreshToken: null,
  account: { id: "100200300400", server: "waba-999" },
  lifetime: { _tag: "Lasting" },
  scopes: ["whatsapp_business_messaging", "whatsapp_business_management"],
};

describe("WhatsApp Business Cloud API adapter and inbox", () => {
  it.effect("connects WABA phone numbers via OAuth / Embedded Signup", () =>
    Effect.gen(function* () {
      const requests: Array<{ readonly method: string; readonly url: string }> = [];
      const http = PlatformHttp.of({
        send: (req) =>
          Effect.sync(() => {
            requests.push({ method: req.method, url: req.url.toString() });
            if (req.url.pathname.endsWith("/oauth/access_token")) {
              return jsonResponse(200, { access_token: "synthetic-wa-exchanged" });
            }
            if (req.url.pathname.endsWith("/me/businesses")) {
              return jsonResponse(200, {
                data: [
                  {
                    id: "biz-1",
                    name: "Synthetic Biz",
                    owned_whatsapp_business_accounts: {
                      data: [{ id: "waba-1", name: "Synthetic Support" }],
                    },
                  },
                ],
              });
            }
            if (req.url.pathname.endsWith("/waba-1/phone_numbers")) {
              return jsonResponse(200, {
                data: [
                  {
                    id: "phone-1",
                    display_phone_number: "+1 415 555 0100",
                    verified_name: "Synthetic Co",
                  },
                ],
              });
            }
            return jsonResponse(404, { error: { code: 100, message: "not found" } });
          }),
      });

      const adapter = yield* whatsappAdapter({
        appId: "app-wa-1",
        appSecret: Redacted.make("secret-wa-1"),
        configId: "cfg-embedded-1",
        webhookVerifyToken: Redacted.make("verify-tok-1"),
        apiBaseUrl: "https://graph.whatsapp.test",
      }).pipe(Effect.provideService(PlatformHttp, http));

      assert.strictEqual(adapter.signIn._tag, "Redirect");
      if (adapter.signIn._tag !== "Redirect") return;

      const started = yield* adapter.signIn.start({
        state: "state-1",
        redirectUri: "https://peal.example/connect/whatsapp/callback",
        server: null,
      });
      const parsedStart = new URL(started.url);
      assert.strictEqual(parsedStart.searchParams.get("client_id"), "app-wa-1");
      assert.strictEqual(parsedStart.searchParams.get("config_id"), "cfg-embedded-1");
      assert.strictEqual(parsedStart.searchParams.get("extras"), JSON.stringify({ setup: {} }));

      const reached = yield* adapter.signIn.complete({
        code: "code-123",
        redirectUri: "https://peal.example/connect/whatsapp/callback",
        kept: "",
        server: null,
      });
      assert.strictEqual(reached.length, 1);
      assert.strictEqual(reached[0]?.platformAccountId, "phone-1");
      assert.strictEqual(reached[0]?.secret.account?.id, "phone-1");
      assert.strictEqual(reached[0]?.secret.account?.server, "waba-1");
    }),
  );

  it.effect(
    "sends text, media, interactive buttons/lists, approved templates, reactions, and resolves media",
    () =>
      Effect.gen(function* () {
        const sentBodies: Array<Record<string, unknown>> = [];
        let nextError: { readonly status: number; readonly body: unknown } | "lost" | null = null;
        let msgCounter = 0;

        const http = PlatformHttp.of({
          send: (req) => {
            if (nextError === "lost") {
              nextError = null;
              return Effect.fail({
                _tag: "NoAnswer" as const,
                sent: "lost" as const,
                reason: null,
              });
            }
            if (nextError !== null) {
              const err = nextError;
              nextError = null;
              return Effect.succeed(jsonResponse(err.status, err.body));
            }
            if (req.url.pathname.endsWith("/100200300400/messages") && req.method === "POST") {
              const body = JSON.parse(decoder.decode(req.body ?? new Uint8Array())) as Record<
                string,
                unknown
              >;
              sentBodies.push(body);
              msgCounter += 1;
              return Effect.succeed(
                jsonResponse(200, {
                  messaging_product: "whatsapp",
                  messages: [{ id: `wamid.out.${msgCounter}` }],
                }),
              );
            }
            if (req.url.pathname.endsWith("/media-99") && req.method === "GET") {
              return Effect.succeed(
                jsonResponse(200, {
                  id: "media-99",
                  url: "https://lookaside.whatsapp.test/media-99",
                  mime_type: "image/jpeg",
                  file_size: 2048,
                }),
              );
            }
            if (req.url.pathname.endsWith("/waba-999/subscribed_apps")) {
              return Effect.succeed(jsonResponse(200, { success: true }));
            }
            return Effect.succeed(
              jsonResponse(404, { error: { code: 100, message: "not found" } }),
            );
          },
        });

        const inbox = yield* whatsappInbox({
          apiBaseUrl: "https://graph.whatsapp.test",
          webhookVerifyToken: Redacted.make("verify-wa"),
        }).pipe(Effect.provideService(PlatformHttp, http));
        const messages = inbox.messages!;
        const startedAt = yield* DateTime.now;

        // Open outbound conversation strips '+' and formatting.
        const opened = yield* messages.openConversation!({
          secret: waSecret,
          participantId: "+1 (415) 555-0199",
        });
        assert.strictEqual(opened.platformConversationId, "14155550199");

        // 1. Free-text
        const r1 = yield* messages.send({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          text: "Hello from Peal",
          idempotencyKey: "wa-1",
          startedAt,
        });
        assert.deepStrictEqual(r1, {
          _tag: "Sent",
          platformReplyId: "wamid.out.1",
          permalink: null,
        });

        // 2. Approved template (for outside 24h window)
        const r2 = yield* messages.send({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          text: "",
          idempotencyKey: "wa-2",
          startedAt,
          template: {
            name: "order_update",
            language: "en_US",
            components: [{ type: "body", parameters: [{ type: "text", text: "ORD-42" }] }],
          },
        });
        assert.strictEqual(r2._tag, "Sent");

        // 3. Interactive reply buttons
        const r3 = yield* messages.send({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          text: "Confirm booking?",
          idempotencyKey: "wa-3",
          startedAt,
          buttons: [
            { type: "postback", title: "Yes", payload: "CONFIRM_YES" },
            { type: "postback", title: "No", payload: "CONFIRM_NO" },
          ],
        });
        assert.strictEqual(r3._tag, "Sent");

        // 4. Interactive list (quickReplies)
        const r4 = yield* messages.send({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          text: "Pick a topic",
          idempotencyKey: "wa-4",
          startedAt,
          quickReplies: [
            { title: "Billing", payload: "TOPIC_BILLING" },
            { title: "Support", payload: "TOPIC_SUPPORT" },
          ],
        });
        assert.strictEqual(r4._tag, "Sent");

        // 5. Document attachment with caption
        const r5 = yield* messages.send({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          text: "Your invoice",
          idempotencyKey: "wa-5",
          startedAt,
          attachments: [
            { type: "file", url: "https://cdn.peal.example/invoice.pdf", filename: "invoice.pdf" },
          ],
        });
        assert.strictEqual(r5._tag, "Sent");

        assert.strictEqual(sentBodies[0]?.["type"], "text");
        assert.strictEqual(sentBodies[1]?.["type"], "template");
        assert.strictEqual(sentBodies[2]?.["type"], "interactive");
        assert.strictEqual(
          (sentBodies[2]?.["interactive"] as Record<string, unknown> | undefined)?.["type"],
          "button",
        );
        assert.strictEqual(
          (sentBodies[3]?.["interactive"] as Record<string, unknown> | undefined)?.["type"],
          "list",
        );
        assert.strictEqual(sentBodies[4]?.["type"], "document");

        // 6. Reactions & attachment resolution & webhook follow/unfollow
        yield* messages.react!({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          platformMessageId: "wamid.in.1",
          action: "add",
          emoji: "❤️",
        });
        const media = yield* messages.getAttachment!({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          platformMessageId: "media-99",
          index: 0,
        });
        assert.strictEqual(media?.url, "https://lookaside.whatsapp.test/media-99");
        assert.strictEqual(media?.type, "image");
        yield* messages.follow!({ secret: waSecret });
        yield* messages.unfollow!({ secret: waSecret });

        // 7. Error mapping: 131047 -> windowClosed, lost network -> Unconfirmed
        nextError = {
          status: 400,
          body: { error: { code: 131_047, message: "Re-engagement message" } },
        };
        const err = yield* Effect.flip(
          messages.send({
            secret: waSecret,
            platformConversationId: opened.platformConversationId,
            text: "Outside 24h",
            idempotencyKey: "wa-err-1",
            startedAt,
          }),
        );
        assert.strictEqual(err.reason, "windowClosed");

        nextError = "lost";
        const unconfirmed = yield* messages.send({
          secret: waSecret,
          platformConversationId: opened.platformConversationId,
          text: "Lost response",
          idempotencyKey: "wa-lost-1",
          startedAt,
        });
        assert.deepStrictEqual(unconfirmed, { _tag: "Unconfirmed", reason: "noResponse" });
      }),
  );

  it.effect(
    "ingests WhatsApp webhooks into ConversationStore and emits privacy-safe delivery/read/failed events",
    () =>
      Effect.gen(function* () {
        const ws = WorkspaceId.make("ws-wa-1");
        const sa = SocialAccountId.make("sa-wa-1");
        const { layer: storeLayer } = memoryConversationStore();
        const facts: Array<Fact> = [];
        const announcementsLayer = Layer.succeed(
          Announcements,
          Announcements.of({
            announce: (fact) =>
              Effect.sync(() => {
                facts.push(fact);
              }),
          }),
        );
        const socialAccountsLayer = Layer.succeed(SocialAccountsInternalApi.Client, {
          Access: {
            get: () =>
              Effect.succeed({
                _tag: "Connected" as const,
                workspaceId: ws,
                platform: "whatsapp" as const,
                login: null,
                disabled: false,
                reconnectNeeded: false,
              }),
          },
        } as unknown as typeof SocialAccountsInternalApi.Client.Service);

        const deps = Layer.mergeAll(
          MemoryAccountDirectory,
          storeLayer,
          announcementsLayer,
          socialAccountsLayer,
        );

        yield* Effect.gen(function* () {
          const directory = yield* AccountDirectory;
          const store = yield* ConversationStore;
          yield* directory.remember("whatsapp", "100200300400", sa);

          const now = DateTime.makeUnsafe("2026-12-05T10:00:00Z");
          const webhookBody = JSON.stringify({
            object: "whatsapp_business_account",
            entry: [
              {
                id: "waba-999",
                changes: [
                  {
                    field: "messages",
                    value: {
                      metadata: { phone_number_id: "100200300400" },
                      contacts: [{ wa_id: "14155550199", profile: { name: "Synthetic Customer" } }],
                      messages: [
                        {
                          id: "wamid.in.1",
                          from: "14155550199",
                          timestamp: "1796464740",
                          type: "text",
                          text: { body: "Sensitive customer secret text" },
                        },
                        {
                          id: "wamid.in.2",
                          from: "14155550199",
                          timestamp: "1796464750",
                          type: "image",
                          image: {
                            id: "media-99",
                            mime_type: "image/jpeg",
                            caption: "Photo caption",
                          },
                        },
                      ],
                      statuses: [
                        {
                          id: "wamid.out.1",
                          recipient_id: "14155550199",
                          status: "delivered",
                          timestamp: "1796464760",
                        },
                        {
                          id: "wamid.out.1",
                          recipient_id: "14155550199",
                          status: "read",
                          timestamp: "1796464770",
                        },
                        {
                          id: "wamid.out.2",
                          recipient_id: "14155550199",
                          status: "failed",
                          timestamp: "1796464780",
                          errors: [{ code: 131_047, title: "Re-engagement message" }],
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          });

          const count = yield* receiveWhatsAppEvents(webhookBody, now);
          assert.strictEqual(count, 5);

          // Conversation exists with lastFromOthersAt set (24h window open) & attachment stored
          const convId = ConversationId.make(`${sa}/14155550199`);
          const fact = yield* store.facts(convId);
          assert.isTrue(Option.isSome(fact));
          if (Option.isSome(fact)) {
            assert.strictEqual(fact.value.platform, "whatsapp");
            assert.isNotNull(fact.value.lastFromOthersAt);
            assert.strictEqual(fact.value.participants[0]?.displayName, "Synthetic Customer");
          }
          const imgMsg = yield* store.message(convId, "wamid.in.2");
          assert.isTrue(Option.isSome(imgMsg));
          if (Option.isSome(imgMsg)) {
            assert.strictEqual(imgMsg.value.attachments?.[0]?.platformAttachmentId, "media-99");
          }

          // Webhook announcements carry IDs, states, and instants ONLY — never message text!
          assert.strictEqual(facts.filter((f) => f._tag === "MessageReceived").length, 2);
          assert.strictEqual(facts.filter((f) => f._tag === "MessageDelivered").length, 1);
          assert.strictEqual(facts.filter((f) => f._tag === "MessageRead").length, 1);
          const failed = facts.find((f) => f._tag === "MessageFailed");
          assert.isDefined(failed);
          assert.strictEqual(
            failed?._tag === "MessageFailed" ? failed.reason : null,
            "windowClosed",
          );
          assert.notInclude(JSON.stringify(facts), "Sensitive customer secret text");
          assert.notInclude(JSON.stringify(facts), "Photo caption");
        }).pipe(Effect.provide(deps));
      }),
  );
});
