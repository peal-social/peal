import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { servePeal } from "../src/Http.ts";
import { sweepBroadcasts } from "../src/Inbox/BroadcastRunner.ts";
import { FakeInbox } from "../src/Inbox/FakeInbox.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// End-to-end tests of `/api/v1/broadcasts` covering CRUD, opt-in consent enforcement,
// WhatsApp template rules, Meta 24h window rules, idempotent per-recipient sends,
// accurate `outboundMessages` metering, scheduling/cancellation, and workspace isolation.
// Synthetic data only.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ STRIPE_SECRET_KEY: "sk_test_synthetic" })),
    ),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers?: Record<string, string>) =>
  (headers === undefined ? request : HttpClientRequest.setHeaders(request, headers)).pipe(
    HttpClient.execute,
    Effect.flatMap((response) =>
      response.status === 204
        ? Effect.succeed({ status: 204, body: null as any })
        : Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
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
    const platformAccountId = `platform-account-${name}`;
    const savedGeneration = yield* vault.save(
      socialAccountId,
      platform,
      {
        accessToken: `synthetic-token-${name}`,
        refreshToken: null,
        account: { id: platformAccountId, server: null },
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
          claim: yield* claimOf(workspaceId, platform, platformAccountId),
          platformAccountId,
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

const ws = WorkspaceId.make("ws-public-broadcasts");
const otherWs = WorkspaceId.make("ws-public-broadcasts-other");

describe("the Broadcasts API (/api/v1/broadcasts)", () => {
  it.live(
    "enforces opt-in consent, WhatsApp template & Meta 24h rules, idempotent sends, accurate outboundMessages metering, and scheduling/cancel",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const apiKey = yield* keyOf(ownerSession, ws, [
          "inbox:read",
          "inbox:reply",
          "messages:read",
          "messages:send",
        ]);
        const otherSession = yield* openWorkspace(otherWs);
        const otherHeaders = browser(otherSession, otherWs);
        const otherKey = yield* keyOf(otherSession, otherWs, ["messages:read", "messages:send"]);

        const waAccount = yield* connectAccount(ws, "whatsapp", "bc-wa", ownerHeaders);
        const fbAccount = yield* connectAccount(ws, "facebook", "bc-fb", ownerHeaders);
        const liAccount = yield* connectAccount(otherWs, "linkedin", "bc-li", otherHeaders);

        // 1. Non-messaging platform returns 400 PlatformNotSupported
        const liCreate = yield* call(
          HttpClientRequest.post("/api/v1/broadcasts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: liAccount,
              name: "Unsupported",
              text: "Hello",
            }),
          ),
          otherKey,
        );
        assert.strictEqual(liCreate.status, 400, JSON.stringify(liCreate.body));
        assert.strictEqual(liCreate.body.code, "platform_not_supported");

        // 2. Create contacts:
        //    - Alice: subscribed, WA + FB (with open FB 24h window), tag "vip"
        //    - Bob: subscribed initially, will opt out BEFORE send, WA + FB, tag "vip"
        //    - Cara: already unsubscribed, WA, tag "vip"
        //    - Dan: subscribed, FB only (NO open FB 24h window), tag "fb-only"
        const createContact = (body: {
          readonly displayName: string;
          readonly tags: ReadonlyArray<string>;
          readonly isSubscribed: boolean;
          readonly channels: ReadonlyArray<{
            readonly platform: Platform;
            readonly platformUserId: string;
            readonly socialAccountId: SocialAccountId;
          }>;
        }) =>
          call(
            HttpClientRequest.post("/api/v1/contacts").pipe(HttpClientRequest.bodyJsonUnsafe(body)),
            apiKey,
          );

        const alice = yield* createContact({
          displayName: "Alice",
          tags: ["vip"],
          isSubscribed: true,
          channels: [
            { platform: "whatsapp", platformUserId: "wa-alice", socialAccountId: waAccount },
            { platform: "facebook", platformUserId: "fb-alice", socialAccountId: fbAccount },
          ],
        });
        const bob = yield* createContact({
          displayName: "Bob",
          tags: ["vip"],
          isSubscribed: true,
          channels: [
            { platform: "whatsapp", platformUserId: "wa-bob", socialAccountId: waAccount },
            { platform: "facebook", platformUserId: "fb-bob", socialAccountId: fbAccount },
          ],
        });
        const cara = yield* createContact({
          displayName: "Cara",
          tags: ["vip"],
          isSubscribed: false,
          channels: [
            { platform: "whatsapp", platformUserId: "wa-cara", socialAccountId: waAccount },
          ],
        });
        const dan = yield* createContact({
          displayName: "Dan",
          tags: ["fb-only"],
          isSubscribed: true,
          channels: [
            { platform: "facebook", platformUserId: "fb-dan", socialAccountId: fbAccount },
          ],
        });
        assert.strictEqual(alice.status, 200);
        assert.strictEqual(bob.status, 200);
        assert.strictEqual(cara.status, 200);
        assert.strictEqual(dan.status, 200);

        // Seed an open 24h inbound conversation for Alice on Facebook (none for Dan or WA)
        const now = yield* DateTime.now;
        const conversations = yield* ConversationStore;
        yield* conversations.write({
          socialAccountId: fbAccount,
          at: now,
          since: DateTime.subtract(now, { hours: 1 }),
          listedWhole: true,
          conversations: [
            {
              conversation: {
                conversationId: ConversationId.make(`${fbAccount}/fb-conv-alice`),
                workspaceId: ws,
                socialAccountId: fbAccount,
                platform: "facebook",
                platformConversationId: "fb-conv-alice",
                participants: [{ platformId: "fb-alice", handle: "", displayName: "Alice" }],
                request: false,
                revision: "rev-1",
              },
              complete: true,
              deleted: [],
              messages: [
                {
                  platformMessageId: "m-alice-1",
                  fromSocialAccount: false,
                  senderId: "fb-alice",
                  text: "Hi there!",
                  sentAt: DateTime.subtract(now, { minutes: 10 }),
                  files: 0,
                },
              ],
            },
          ],
        });

        // Baseline usage check: reads never meter outboundMessages
        const listEmpty = yield* call(HttpClientRequest.get("/api/v1/broadcasts"), apiKey);
        assert.strictEqual(listEmpty.status, 200);
        const usageBefore = yield* call(HttpClientRequest.get("/api/v1/usage"), ownerHeaders);
        assert.strictEqual(usageBefore.status, 200);
        assert.strictEqual(usageBefore.body.meters.outboundMessages.used, 0);

        // 3. WhatsApp broadcast WITHOUT template outside 24h window -> skipped (`templateRequired`)
        const waNoTpl = yield* call(
          HttpClientRequest.post("/api/v1/broadcasts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: waAccount,
              name: "WA No Template",
              text: "Free-form message outside 24h",
            }),
          ),
          apiKey,
        );
        assert.strictEqual(waNoTpl.status, 200);
        const waNoTplId = waNoTpl.body.id as string;

        const addRes1 = yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${waNoTplId}/recipients`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              tags: ["vip"],
              contactIds: [dan.body.id],
            }),
          ),
          apiKey,
        );
        assert.strictEqual(addRes1.status, 200, JSON.stringify(addRes1.body));
        // Alice + Bob added; Cara skippedUnsubscribed; Dan skippedMissingChannel (FB only)
        assert.strictEqual(addRes1.body.added, 2);
        assert.strictEqual(addRes1.body.skippedUnsubscribed, 1);
        assert.strictEqual(addRes1.body.skippedMissingChannel, 1);

        const sendNoTpl = yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${waNoTplId}/send`),
          apiKey,
        );
        assert.strictEqual(sendNoTpl.status, 200);
        assert.strictEqual(sendNoTpl.body.counts.sent, 0);
        assert.strictEqual(sendNoTpl.body.counts.skipped, 2);
        const noTplRecs = yield* call(
          HttpClientRequest.get(`/api/v1/broadcasts/${waNoTplId}/recipients?status=skipped`),
          apiKey,
        );
        assert.strictEqual(noTplRecs.status, 200);
        assert.deepStrictEqual(
          noTplRecs.body.items.map((r: any) => r.failureReason),
          ["templateRequired", "templateRequired"],
        );

        // 4. WhatsApp broadcast WITH approved template + live opt-out gate for Bob + idempotent double-send!
        const waTpl = yield* call(
          HttpClientRequest.post("/api/v1/broadcasts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: waAccount,
              name: "WA Launch Template",
              text: "Welcome to our launch",
              template: { name: "launch_announce", language: "en_US" },
            }),
          ),
          apiKey,
        );
        assert.strictEqual(waTpl.status, 200);
        const waTplId = waTpl.body.id as string;

        // Patch draft name
        const patched = yield* call(
          HttpClientRequest.patch(`/api/v1/broadcasts/${waTplId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "WA Spring Launch" }),
          ),
          apiKey,
        );
        assert.strictEqual(patched.status, 200);
        assert.strictEqual(patched.body.name, "WA Spring Launch");

        yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${waTplId}/recipients`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ contactIds: [alice.body.id, bob.body.id] }),
          ),
          apiKey,
        );

        // Bob opts out AFTER being added, BEFORE send!
        const optOutBob = yield* call(
          HttpClientRequest.patch(`/api/v1/contacts/${bob.body.id}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ isSubscribed: false }),
          ),
          apiKey,
        );
        assert.strictEqual(optOutBob.status, 200);

        // Workspace isolation check: other workspace cannot read this broadcast
        const otherGet = yield* call(
          HttpClientRequest.get(`/api/v1/broadcasts/${waTplId}`),
          otherKey,
        );
        assert.strictEqual(otherGet.status, 404);

        const fake = yield* FakeInbox;
        const sentBefore = (yield* fake.state).sent.length;

        const firstSend = yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${waTplId}/send`),
          apiKey,
        );
        assert.strictEqual(firstSend.status, 200, JSON.stringify(firstSend.body));
        assert.strictEqual(firstSend.body.status, "completed");
        assert.strictEqual(firstSend.body.counts.sent, 1);
        assert.strictEqual(firstSend.body.counts.skipped, 1);

        const sentAfterFirst = (yield* fake.state).sent.length;
        assert.strictEqual(sentAfterFirst - sentBefore, 1);

        // Second send attempt on completed broadcast is idempotent (200) and NEVER double-messages!
        const secondSend = yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${waTplId}/send`),
          apiKey,
        );
        assert.strictEqual(secondSend.status, 200);
        assert.strictEqual(secondSend.body.status, "completed");
        assert.strictEqual(secondSend.body.counts.sent, 1);
        assert.strictEqual((yield* fake.state).sent.length, sentAfterFirst);

        // 5. Facebook broadcast: Alice (open 24h window) -> sent; Dan (no open window) -> skipped (`windowClosed`)
        const fbBc = yield* call(
          HttpClientRequest.post("/api/v1/broadcasts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: fbAccount,
              name: "FB Windowed Followup",
              text: "Thanks for reaching out!",
            }),
          ),
          apiKey,
        );
        assert.strictEqual(fbBc.status, 200);
        const fbBcId = fbBc.body.id as string;

        yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${fbBcId}/recipients`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ contactIds: [alice.body.id, dan.body.id] }),
          ),
          apiKey,
        );

        // Schedule and run via sweepBroadcasts
        const future = DateTime.addDuration(now, Duration.hours(2));
        const scheduled = yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${fbBcId}/schedule`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ scheduledAt: DateTime.formatIso(future) }),
          ),
          apiKey,
        );
        assert.strictEqual(scheduled.status, 200);
        assert.strictEqual(scheduled.body.status, "scheduled");

        const ranCount = yield* sweepBroadcasts(DateTime.addDuration(future, Duration.minutes(1)));
        assert.strictEqual(ranCount, 1);

        const fbAfter = yield* call(HttpClientRequest.get(`/api/v1/broadcasts/${fbBcId}`), apiKey);
        assert.strictEqual(fbAfter.status, 200);
        assert.strictEqual(fbAfter.body.status, "completed");
        assert.strictEqual(fbAfter.body.counts.sent, 1);
        assert.strictEqual(fbAfter.body.counts.skipped, 1);

        // Accurate metering: exactly 2 messages sent total (1 WA + 1 FB), 0 for skipped/reads!
        const usageAfter = yield* eventually(
          call(HttpClientRequest.get("/api/v1/usage"), ownerHeaders),
          (res) => res.status === 200 && res.body.meters.outboundMessages.used === 2,
        );
        assert.strictEqual(usageAfter.body.meters.outboundMessages.used, 2);

        // 6. Schedule + Cancel + Delete draft
        const draftBc = yield* call(
          HttpClientRequest.post("/api/v1/broadcasts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: fbAccount,
              name: "To Be Cancelled",
              text: "Cancel me",
            }),
          ),
          apiKey,
        );
        assert.strictEqual(draftBc.status, 200);
        const cancelId = draftBc.body.id as string;
        yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${cancelId}/schedule`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ scheduledAt: DateTime.formatIso(future) }),
          ),
          apiKey,
        );
        const cancelled = yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${cancelId}/cancel`),
          apiKey,
        );
        assert.strictEqual(cancelled.status, 200);
        assert.strictEqual(cancelled.body.status, "cancelled");

        // Sending a cancelled broadcast fails with 409 BroadcastNotSendable
        const sendCancelled = yield* call(
          HttpClientRequest.post(`/api/v1/broadcasts/${cancelId}/send`),
          apiKey,
        );
        assert.strictEqual(sendCancelled.status, 409);
        assert.strictEqual(sendCancelled.body._tag, "BroadcastNotSendable");

        const delDraft = yield* call(
          HttpClientRequest.post("/api/v1/broadcasts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: fbAccount,
              name: "Delete Me",
              text: "Gone",
            }),
          ),
          apiKey,
        );
        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/broadcasts/${delDraft.body.id}`),
          apiKey,
        );
        assert.strictEqual(deleted.status, 204);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
