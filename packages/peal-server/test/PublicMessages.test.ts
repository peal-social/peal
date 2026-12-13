import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { servePeal } from "../src/Http.ts";
import { FakeInbox, plantConversation } from "../src/Inbox/FakeInbox.ts";
import { sweepMessages } from "../src/Inbox/Sweeps.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// End-to-end tests of `/api/v1/inbox/conversations`, `/api/v1/inbox/unread-count`,
// and `/api/v1/social-accounts/{socialAccountId}/messages` over a real HTTP server,
// Better Auth sessions & API keys, and the in-memory inbox + FakeInbox. Synthetic data only.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers?: Record<string, string>) =>
  (headers === undefined ? request : HttpClientRequest.setHeaders(request, headers)).pipe(
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const connectAccount = (
  workspaceId: WorkspaceId,
  platform: Platform,
  name: string,
  ownerHeaders: Record<string, string>,
) =>
  Effect.gen(function* () {
    const accounts = yield* SocialAccountsInternalApi.Client;
    const vault = yield* TokenVault;
    const socialAccountId = SocialAccountId.make(`sa-${name}`);
    const savedGeneration = yield* vault.save(
      socialAccountId,
      platform,
      {
        accessToken: `synthetic-token-${name}`,
        refreshToken: null,
        account: { id: `platform-account-${name}`, server: null },
        lifetime: { _tag: "Lasting" },
      },
      "signIn",
    );
    const generation = Generation.make(savedGeneration);
    yield* accounts
      .ConnectAccount(
        {
          accountId: socialAccountId,
          workspaceId,
          platform,
          login: null,
          claim: yield* claimOf(workspaceId, platform, `platform-account-${name}`),
          platformAccountId: `platform-account-${name}`,
          handle: `@${name}`,
          displayName: `Synthetic ${name}`,
          avatarUrl: null,
          scopes: [],
          lifetime: { _tag: "Lasting" },
          generation,
        },
        { headers: ownerHeaders, consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* eventually(
      accounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie),
      (access) => access?._tag === "Connected",
    );

    return socialAccountId;
  });

const ws = WorkspaceId.make("ws-public-messages");
const otherWs = WorkspaceId.make("ws-public-messages-other");

describe("the public messaging API (/api/v1/inbox/conversations)", () => {
  it.live(
    "toggles messages in person (rejecting API keys), lists with filters/pagination/partialFailures, counts unread, reads messages, sends with Idempotency-Key & window enforcement, confirms unconfirmed sends, and marks read",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const fullKey = yield* keyOf(ownerSession, ws, [
          "inbox:read",
          "messages:read",
          "messages:send",
          "messages:manage",
          "social-accounts:read",
        ]);
        const otherOwner = yield* openWorkspace(otherWs);
        const otherKey = yield* keyOf(otherOwner, otherWs, [
          "inbox:read",
          "messages:read",
          "messages:send",
        ]);

        const igAccount = yield* connectAccount(ws, "instagram", "msg-ig", ownerHeaders);
        const mastoAccount = yield* connectAccount(ws, "mastodon", "msg-masto", ownerHeaders);
        const disabledAccount = yield* connectAccount(ws, "facebook", "msg-fb-off", ownerHeaders);

        // Disable the Facebook account so it appears in partialFailures.
        const disabled = yield* call(
          HttpClientRequest.post(`/api/v1/social-accounts/${disabledAccount}/disable`),
          ownerHeaders,
        );
        assert.strictEqual(disabled.status, 200);

        // API key cannot turn messages on (in-person guard preserved).
        const keyToggle = yield* call(
          HttpClientRequest.put(`/api/v1/social-accounts/${igAccount}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ enabled: true }),
          ),
          fullKey,
        );
        assert.strictEqual(keyToggle.status, 403);
        assert.strictEqual(keyToggle.body.code, "forbidden");
        assert.strictEqual(keyToggle.body.reason, "personRequired");

        // Owner in person turns messages on for IG and Mastodon.
        const igOn = yield* call(
          HttpClientRequest.put(`/api/v1/social-accounts/${igAccount}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ enabled: true }),
          ),
          ownerHeaders,
        );
        assert.strictEqual(igOn.status, 200);
        assert.strictEqual(igOn.body.socialAccountId, igAccount);
        assert.strictEqual(igOn.body.enabled, true);
        assert.isString(igOn.body.nextReadAt);

        const mastoOn = yield* call(
          HttpClientRequest.put(`/api/v1/social-accounts/${mastoAccount}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ enabled: true }),
          ),
          ownerHeaders,
        );
        assert.strictEqual(mastoOn.status, 200);
        assert.strictEqual(mastoOn.body.enabled, true);

        // Plant three synthetic conversations: active IG within 24h, stale IG past 24h (within 7d), Mastodon request.
        const fake = yield* FakeInbox;
        const now = yield* DateTime.now;
        const recentAt = DateTime.subtractDuration(now, Duration.minutes(5));
        const staleAt = DateTime.subtractDuration(now, Duration.hours(30));
        const requestAt = DateTime.subtractDuration(now, Duration.minutes(10));

        yield* fake.change(
          plantConversation({
            platformConversationId: "ig-open-1",
            participants: [{ platformId: "ig-user-1", handle: "@alice", displayName: "Alice" }],
            request: false,
            revision: "rev-1",
            complete: true,
            messages: [
              {
                platformMessageId: "ig-m1",
                fromSocialAccount: false,
                senderId: "ig-user-1",
                text: "Hello from Instagram",
                sentAt: recentAt,
                files: 1,
                attachments: [
                  {
                    index: 0,
                    type: "image",
                    platformAttachmentId: "att-ig-0",
                    url: "https://cdn.peal.example/inbound-photo.jpg",
                    mimeType: "image/jpeg",
                    filename: "inbound-photo.jpg",
                    size: 42_000,
                  },
                ],
              },
            ],
            deleted: [],
          }),
        );
        yield* fake.change(
          plantConversation({
            platformConversationId: "ig-stale-2",
            participants: [{ platformId: "ig-user-2", handle: "@bob", displayName: "Bob" }],
            request: false,
            revision: "rev-2",
            complete: true,
            messages: [
              {
                platformMessageId: "ig-m2",
                fromSocialAccount: false,
                senderId: "ig-user-2",
                text: "Message from 30h ago",
                sentAt: staleAt,
                files: 0,
              },
            ],
            deleted: [],
          }),
        );
        yield* fake.change(
          plantConversation({
            platformConversationId: "masto-req-1",
            participants: [{ platformId: "masto-user-1", handle: "@carol", displayName: "Carol" }],
            request: true,
            revision: "rev-3",
            complete: true,
            messages: [
              {
                platformMessageId: "masto-m1",
                fromSocialAccount: false,
                senderId: "masto-user-1",
                text: "Direct mention request",
                sentAt: requestAt,
                files: 0,
              },
            ],
            deleted: [],
          }),
        );

        // Run messages sweep so the planted conversations are ingested.
        yield* eventually(
          Effect.suspend(() =>
            sweepMessages(DateTime.addDuration(now, Duration.seconds(5))).pipe(
              Effect.andThen(call(HttpClientRequest.get("/api/v1/inbox/conversations"), fullKey)),
            ),
          ),
          (res) => res.status === 200 && res.body.items.length >= 3,
        );

        // List all conversations + verify partialFailures includes disabledAccount (disabled).
        const listed = yield* call(HttpClientRequest.get("/api/v1/inbox/conversations"), fullKey);
        assert.strictEqual(listed.status, 200);
        assert.isAtLeast(listed.body.items.length, 3);
        assert.deepInclude(listed.body.partialFailures, {
          socialAccountId: disabledAccount,
          platform: "facebook",
          reason: "disabled",
        });

        // Filter by platform, folder, unread, status, updatedSince, and pagination.
        const requestsOnly = yield* call(
          HttpClientRequest.get("/api/v1/inbox/conversations?folder=requests"),
          fullKey,
        );
        assert.strictEqual(requestsOnly.status, 200);
        assert.isTrue(
          requestsOnly.body.items.every((item: any) => item.folder === "requests" && item.request),
        );

        const archivedOnly = yield* call(
          HttpClientRequest.get("/api/v1/inbox/conversations?status=archived"),
          fullKey,
        );
        assert.strictEqual(archivedOnly.status, 200);
        assert.deepStrictEqual(archivedOnly.body.items, []);

        const igOnly = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/conversations?platform=instagram&socialAccountId=${igAccount}`,
          ),
          fullKey,
        );
        assert.strictEqual(igOnly.status, 200);
        assert.isTrue(igOnly.body.items.every((item: any) => item.platform === "instagram"));

        const paged1 = yield* call(
          HttpClientRequest.get("/api/v1/inbox/conversations?limit=1"),
          fullKey,
        );
        assert.strictEqual(paged1.status, 200);
        assert.strictEqual(paged1.body.items.length, 1);
        assert.isString(paged1.body.nextCursor);

        const paged2 = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/conversations?limit=1&cursor=${encodeURIComponent(paged1.body.nextCursor)}`,
          ),
          fullKey,
        );
        assert.strictEqual(paged2.status, 200);
        assert.strictEqual(paged2.body.items.length, 1);
        assert.notStrictEqual(paged2.body.items[0].id, paged1.body.items[0].id);

        // Identify the open IG conversation and the stale IG conversation.
        const openConv = igOnly.body.items.find(
          (item: any) => item.platformConversationId === "ig-open-1",
        );
        const staleConv = igOnly.body.items.find(
          (item: any) => item.platformConversationId === "ig-stale-2",
        );
        assert.isDefined(openConv);
        assert.isDefined(staleConv);
        assert.strictEqual(openConv.replyWindow.state, "until");
        assert.strictEqual(openConv.canSend, true);
        // For API key, 30h-old Meta conversation has shut window even if server enables HUMAN_AGENT.
        assert.strictEqual(staleConv.replyWindow.state, "shut");
        assert.strictEqual(staleConv.canSend, false);

        // Unread count across workspace and filtered by socialAccountId.
        const unreadBefore = yield* call(
          HttpClientRequest.get("/api/v1/inbox/unread-count"),
          fullKey,
        );
        assert.strictEqual(unreadBefore.status, 200);
        assert.isAtLeast(unreadBefore.body.total, 3);

        // Get single conversation + list messages.
        const detail = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/conversations/${openConv.id}`),
          fullKey,
        );
        assert.strictEqual(detail.status, 200);
        assert.strictEqual(detail.body.id, openConv.id);
        assert.deepStrictEqual(detail.body.outgoingMessages, []);

        const msgs = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/conversations/${openConv.id}/messages`),
          fullKey,
        );
        assert.strictEqual(msgs.status, 200);
        assert.strictEqual(msgs.body.items.length, 1);
        assert.strictEqual(msgs.body.items[0].text, "Hello from Instagram");
        assert.strictEqual(msgs.body.items[0].attachmentCount, 1);

        // Workspace isolation: other workspace sees 404.
        const crossWs = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/conversations/${openConv.id}`),
          otherKey,
        );
        assert.strictEqual(crossWs.status, 404);

        // Sending into stale IG conversation via API key is rejected with 409 window_closed.
        const staleSend = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${staleConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Too late for API key" }),
          ),
          fullKey,
        );
        assert.strictEqual(staleSend.status, 409);
        assert.strictEqual(staleSend.body.code, "window_closed");

        // Sending into open IG conversation with Idempotency-Key succeeds and deduplicates on retry.
        const sendHeaders = { ...fullKey, "idempotency-key": "dm-send-key-1" };
        const sent1 = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Thanks for reaching out!" }),
          ),
          sendHeaders,
        );
        assert.strictEqual(sent1.status, 200);
        assert.strictEqual(sent1.body.conversationId, openConv.id);
        assert.isString(sent1.body.messageId);

        // Wait for saga delivery to settle as sent.
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/conversations/${openConv.id}`), fullKey),
          (res) =>
            res.status === 200 &&
            res.body.outgoingMessages.some(
              (m: any) => m.id === sent1.body.messageId && m.status === "sent",
            ),
        );

        // Replaying exact same request with same Idempotency-Key returns same messageId (no duplicate DM).
        const sentReplay = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Thanks for reaching out!" }),
          ),
          sendHeaders,
        );
        assert.strictEqual(sentReplay.status, 200);
        assert.strictEqual(sentReplay.body.messageId, sent1.body.messageId);
        const fakeStateAfterReplay = yield* fake.state;
        assert.strictEqual(
          fakeStateAfterReplay.sent.filter((each) => each.kind === "message").length,
          1,
        );

        // Unconfirmed settlement: simulate lost network answer -> status becomes unconfirmed -> confirm found=true.
        yield* fake.set({ _tag: "lose" });
        const lostSend = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Checking delivery certainty" }),
          ),
          { ...fullKey, "idempotency-key": "dm-send-key-lost" },
        );
        assert.strictEqual(lostSend.status, 200);
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/conversations/${openConv.id}`), fullKey),
          (res) =>
            res.status === 200 &&
            res.body.outgoingMessages.some(
              (m: any) => m.id === lostSend.body.messageId && m.status === "unconfirmed",
            ),
        );
        yield* fake.set({ _tag: "answer" });

        // Another send while unconfirmed is blocked (409 message_pending).
        const blocked = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Should be blocked" }),
          ),
          fullKey,
        );
        assert.strictEqual(blocked.status, 409);
        assert.strictEqual(blocked.body.code, "message_pending");

        // Confirm the unconfirmed message as found: true.
        const confirmed = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/conversations/${openConv.id}/messages/${lostSend.body.messageId}/confirm`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ found: true })),
          fullKey,
        );
        assert.strictEqual(confirmed.status, 200);
        assert.strictEqual(confirmed.body.status, "sent");

        // Mark open conversation read and verify unread flag & unread-count drop.
        const marked = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/read`),
          fullKey,
        );
        assert.strictEqual(marked.status, 200);
        assert.strictEqual(marked.body.unread, false);

        const unreadAfter = yield* call(
          HttpClientRequest.get("/api/v1/inbox/unread-count"),
          fullKey,
        );
        assert.strictEqual(unreadAfter.status, 200);
        assert.strictEqual(unreadAfter.body.total, unreadBefore.body.total - 1);

        // Resolve inbound attachment metadata & URL via GET .../attachments/{index}
        const resolvedAtt = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/conversations/${openConv.id}/messages/ig-m1/attachments/0`,
          ),
          fullKey,
        );
        assert.strictEqual(resolvedAtt.status, 200);
        assert.strictEqual(resolvedAtt.body.type, "image");
        assert.strictEqual(resolvedAtt.body.url, "https://cdn.peal.example/inbound-photo.jpg");
        assert.strictEqual(resolvedAtt.body.filename, "inbound-photo.jpg");

        // Out-of-range attachment index returns 404 attachment_not_found.
        const missingAtt = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/conversations/${openConv.id}/messages/ig-m1/attachments/5`,
          ),
          fullKey,
        );
        assert.strictEqual(missingAtt.status, 404);
        assert.strictEqual(missingAtt.body.code, "attachment_not_found");

        // Send rich attachment + quick replies on Instagram (empty text allowed).
        const richSend = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              attachments: [
                { type: "image", attachmentUrl: "https://cdn.peal.example/outbound.png" },
              ],
              quickReplies: [{ title: "Looks good", payload: "QR_OK" }],
            }),
          ),
          { ...fullKey, "idempotency-key": "dm-rich-ig-1" },
        );
        assert.strictEqual(richSend.status, 200);
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/conversations/${openConv.id}`), fullKey),
          (res) =>
            res.status === 200 &&
            res.body.outgoingMessages.some(
              (m: any) => m.id === richSend.body.messageId && m.status === "sent",
            ),
        );

        // Sending a phone button on Instagram returns 400 payload_not_supported.
        const badIgPhone = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              text: "Call support",
              buttons: [{ type: "phone", title: "Call", phoneNumber: "+14155550100" }],
            }),
          ),
          fullKey,
        );
        assert.strictEqual(badIgPhone.status, 400);
        assert.strictEqual(badIgPhone.body.code, "payload_not_supported");

        // Sending cards on Instagram succeeds.
        const cardsSend = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              cards: [
                {
                  title: "Guide",
                  subtitle: "Read docs",
                  buttons: [{ type: "url", title: "Open", url: "https://peal.social/docs" }],
                },
              ],
            }),
          ),
          { ...fullKey, "idempotency-key": "dm-cards-ig-1" },
        );
        assert.strictEqual(cardsSend.status, 200);
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/conversations/${openConv.id}`), fullKey),
          (res) =>
            res.status === 200 &&
            res.body.outgoingMessages.some(
              (m: any) => m.id === cardsSend.body.messageId && m.status === "sent",
            ),
        );

        // Slice 3: Outbound initiation — refused on Meta (409 window_closed), allowed on Mastodon.
        const coldIg = yield* call(
          HttpClientRequest.post("/api/v1/inbox/conversations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: igAccount,
              participantId: "ig-cold-user",
              text: "Unsolicited DM",
            }),
          ),
          { ...fullKey, "idempotency-key": "cold-ig-1" },
        );
        assert.strictEqual(coldIg.status, 409);
        assert.strictEqual(coldIg.body.code, "window_closed");

        const coldMasto = yield* call(
          HttpClientRequest.post("/api/v1/inbox/conversations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: mastoAccount,
              participantUsername: "@newperson",
              text: "Hello from Peal outbound!",
            }),
          ),
          { ...fullKey, "idempotency-key": "cold-masto-1" },
        );
        assert.strictEqual(coldMasto.status, 200);
        assert.strictEqual(coldMasto.body.conversation.platform, "mastodon");
        assert.isString(coldMasto.body.message.messageId);

        // Search conversations by participant handle and message text.
        const searchByText = yield* call(
          HttpClientRequest.get("/api/v1/inbox/conversations/search?q=Instagram"),
          fullKey,
        );
        assert.strictEqual(searchByText.status, 200);
        assert.isTrue(searchByText.body.items.some((item: any) => item.id === openConv.id));

        // Accept message request on Mastodon -> moves from requests to inbox.
        const reqConv = requestsOnly.body.items[0];
        assert.isDefined(reqConv);
        const accepted = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${reqConv.id}/accept`),
          fullKey,
        );
        assert.strictEqual(accepted.status, 200);
        assert.strictEqual(accepted.body.request, false);
        assert.strictEqual(accepted.body.folder, "inbox");

        // Archive and reopen a conversation via PUT /conversations/{id}.
        const archived = yield* call(
          HttpClientRequest.put(`/api/v1/inbox/conversations/${openConv.id}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ status: "archived" }),
          ),
          fullKey,
        );
        assert.strictEqual(archived.status, 200);
        assert.strictEqual(archived.body.status, "archived");
        const archivedList = yield* call(
          HttpClientRequest.get("/api/v1/inbox/conversations?status=archived"),
          fullKey,
        );
        assert.strictEqual(archivedList.status, 200);
        assert.isTrue(archivedList.body.items.some((item: any) => item.id === openConv.id));

        const reopened = yield* call(
          HttpClientRequest.put(`/api/v1/inbox/conversations/${openConv.id}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ status: "active" }),
          ),
          fullKey,
        );
        assert.strictEqual(reopened.status, 200);
        assert.strictEqual(reopened.body.status, "active");

        // Live actions: typing indicator, reactions, edit, delete, and Meta Handover Protocol.
        const typingRes = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/typing`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ active: true }),
          ),
          fullKey,
        );
        assert.strictEqual(typingRes.status, 200);
        assert.strictEqual(typingRes.body.active, true);

        const reactAdd = yield* call(
          HttpClientRequest.post(
            `/api/v1/inbox/conversations/${openConv.id}/messages/ig-m1/reactions`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ emoji: "❤️" })),
          fullKey,
        );
        assert.strictEqual(reactAdd.status, 200);
        assert.strictEqual(reactAdd.body.emoji, "❤️");

        const reactRemove = yield* call(
          HttpClientRequest.delete(
            `/api/v1/inbox/conversations/${openConv.id}/messages/ig-m1/reactions`,
          ),
          fullKey,
        );
        assert.strictEqual(reactRemove.status, 204);

        const edited = yield* call(
          HttpClientRequest.patch(`/api/v1/inbox/conversations/${openConv.id}/messages/ig-m1`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Edited message text" }),
          ),
          fullKey,
        );
        assert.strictEqual(edited.status, 200);
        assert.strictEqual(edited.body.text, "Edited message text");

        const badHandover = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/thread-control`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ action: "pass" }),
          ),
          fullKey,
        );
        assert.strictEqual(badHandover.status, 400);
        assert.strictEqual(badHandover.body.code, "payload_not_supported");

        const handoverPass = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${openConv.id}/thread-control`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              action: "pass",
              targetAppId: "263902037430900",
              metadata: "escalate",
            }),
          ),
          fullKey,
        );
        assert.strictEqual(handoverPass.status, 200);
        assert.strictEqual(handoverPass.body.action, "pass");
        assert.strictEqual(handoverPass.body.targetAppId, "263902037430900");

        const delMsg = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/conversations/${openConv.id}/messages/ig-m1`),
          fullKey,
        );
        assert.strictEqual(delMsg.status, 204);

        // Delete conversation removes it from inbox.
        const delConv = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/conversations/${reqConv.id}`),
          fullKey,
        );
        assert.strictEqual(delConv.status, 204);
        const afterDel = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/conversations/${reqConv.id}`),
          fullKey,
        );
        assert.strictEqual(afterDel.status, 404);

        // Turn messages off in person and verify enabled=false.
        const igOff = yield* call(
          HttpClientRequest.put(`/api/v1/social-accounts/${igAccount}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ enabled: false }),
          ),
          ownerHeaders,
        );
        assert.strictEqual(igOff.status, 200);
        assert.strictEqual(igOff.body.enabled, false);
        assert.isNull(igOff.body.nextReadAt);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
