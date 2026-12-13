import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { BroadcastId } from "peal-domain-inbox/Broadcast/Broadcast.id";
import { BroadcastStore, memoryBroadcastStore } from "peal-domain-inbox/Broadcast/BroadcastStore";
import { ContactId } from "peal-domain-inbox/Contact/Contact.id";
import { ContactStore, memoryContactStore } from "peal-domain-inbox/Contact/ContactStore";
import { memoryConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Partners } from "../src/Billing/Partners.ts";
import { executeBroadcast, sweepBroadcasts } from "../src/Inbox/BroadcastRunner.ts";
import { InboxGate } from "../src/Inbox/GateLive.ts";
import type { InboxAdapter } from "../src/Inbox/InboxPlatforms.ts";
import type { Secret } from "../src/SocialAccounts/TokenVault.ts";
import { mockBillingClient, stubReceipt, stubView } from "./stubs.ts";

// Regression tests for BroadcastRunner C-22:
// - CancelledIsTerminal: concurrent cancel during delivery must never be overwritten.
// - NoStrandedSending: broadcasts & recipients stranded in "sending" past lease recover cleanly.
// - Atomic broadcast claim: concurrent runners never execute the same broadcast twice.
// Synthetic data only.

const ws = WorkspaceId.make("ws-broadcast-runner-test");
const account = SocialAccountId.make("sa-broadcast-wa");
const at = (iso: string) => DateTime.makeUnsafe(iso);

const syntheticSecret: Secret = {
  accessToken: "synthetic-access-token",
  refreshToken: null,
  account: { id: "platform-acct-wa", server: null },
  lifetime: { _tag: "Lasting" },
};

const makeBillingStub = () =>
  mockBillingClient({
    Payer: stubView((workspaceId: WorkspaceId) =>
      Effect.succeed({ workspaceId, customerId: workspaceId }),
    ),
    ClaimUsage: () => Effect.succeed(stubReceipt("Billing:stub", { metered: false, used: 0 })),
    ReturnUsage: () => Effect.succeed(stubReceipt("Billing:stub", undefined)),
  });

const makePartnersStub = () =>
  Layer.succeed(Partners, {
    partnerOf: () => Effect.succeed(null),
  });

const makeGate = (
  onSend: (input: {
    readonly platformConversationId: string;
    readonly idempotencyKey: string;
  }) => Effect.Effect<{ readonly _tag: "Sent"; readonly platformReplyId: string }>,
) =>
  Layer.succeed(InboxGate, {
    through: (_socialAccountId, call) => {
      const adapter: InboxAdapter = {
        messages: {
          read: () => Effect.die(new Error("unused in BroadcastRunner test")),
          send: (input) =>
            Effect.map(
              onSend({
                platformConversationId: input.platformConversationId,
                idempotencyKey: input.idempotencyKey,
              }),
              (sent) => ({ ...sent, permalink: null }),
            ),
          find: () => Effect.die(new Error("unused in BroadcastRunner test")),
        },
      };
      return call({
        adapter,
        secret: syntheticSecret,
        workspaceId: ws,
        platform: "whatsapp",
      });
    },
  });

const seedContact = (contactId: ContactId, platformUserId: string, now: DateTime.Utc) =>
  Effect.gen(function* () {
    const contacts = yield* ContactStore;
    yield* contacts.create({
      contactId,
      workspaceId: ws,
      displayName: `Synthetic ${platformUserId}`,
      email: null,
      phone: null,
      notes: null,
      tags: [],
      isSubscribed: true,
      channels: [
        {
          platform: "whatsapp",
          platformUserId,
          socialAccountId: account,
          handle: "",
          displayName: `Synthetic ${platformUserId}`,
          linkedAt: now,
        },
      ],
      fields: {},
      lastInteractionAt: null,
      createdAt: now,
      updatedAt: now,
    });
  });

describe("BroadcastRunner state-machine guarantees (C-22)", () => {
  it.live(
    "preserves cancelled status when a broadcast is cancelled mid-delivery and stops remaining sends",
    () =>
      Effect.gen(function* () {
        const broadcasts = memoryBroadcastStore();
        const contacts = memoryContactStore();
        const conversations = memoryConversationStore();
        const sentTo: Array<string> = [];
        const firstSendStarted = yield* Deferred.make<void>();
        const allowFirstSendToFinish = yield* Deferred.make<void>();
        let sendCalls = 0;

        const layer = Layer.mergeAll(
          broadcasts.layer,
          contacts.layer,
          conversations.layer,
          makeBillingStub(),
          makePartnersStub(),
          makeGate((input) =>
            Effect.gen(function* () {
              sendCalls += 1;
              sentTo.push(input.platformConversationId);
              if (sendCalls === 1) {
                yield* Deferred.succeed(firstSendStarted, undefined);
                yield* Deferred.await(allowFirstSendToFinish);
              }

              return { _tag: "Sent" as const, platformReplyId: `wamid-${sendCalls}` };
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const store = yield* BroadcastStore;
          const t0 = at("2026-12-06T10:00:00Z");
          const bcId = BroadcastId.make("bcast-cancel-race");

          // 6 contacts so with fanout concurrency=4, at least 2 recipients remain queued behind batch 1
          const contactIds = Array.from({ length: 6 }, (_, i) =>
            ContactId.make(`cnt-cancel-${i + 1}`),
          );
          for (const [i, cid] of contactIds.entries()) {
            yield* seedContact(cid, `wa-user-${i + 1}`, t0);
          }

          yield* store.create({
            broadcastId: bcId,
            workspaceId: ws,
            socialAccountId: account,
            platform: "whatsapp",
            name: "Cancel Race Broadcast",
            text: "Synthetic broadcast text",
            template: { name: "promo_v1", language: "en_US" },
            tags: [],
            status: "scheduled",
            scheduledAt: t0,
            startedAt: null,
            completedAt: null,
            createdAt: t0,
            updatedAt: t0,
          });
          yield* store.addRecipients(
            ws,
            bcId,
            contactIds.map((contactId, i) => ({
              contactId,
              platformUserId: `wa-user-${i + 1}`,
            })),
            t0,
          );

          // Fork execution and wait until first recipient is mid-send
          const fiber = yield* Effect.forkChild(executeBroadcast(ws, bcId, t0));
          yield* Deferred.await(firstSendStarted);

          // Concurrent cancel transitions broadcast status to "cancelled"
          const tCancel = at("2026-12-06T10:00:05Z");
          yield* store.setStatus(ws, bcId, "cancelled", {
            scheduledAt: null,
            at: tCancel,
          });

          // Release in-flight delivery and wait for runner to exit
          yield* Deferred.succeed(allowFirstSendToFinish, undefined);
          const result = yield* Fiber.join(fiber);

          assert.isTrue(Option.isSome(result));
          assert.strictEqual(Option.getOrThrow(result).status, "cancelled");

          const storedOption = yield* store.get(ws, bcId);
          const stored = Option.getOrThrow(storedOption);
          assert.strictEqual(stored.status, "cancelled");
          // Remaining recipients queued behind the cancelled broadcast must not all be delivered
          assert.isBelow(sentTo.length, contactIds.length);
        }).pipe(Effect.provide(layer));
      }),
    15_000,
  );

  it.live(
    "recovers broadcasts and recipients stranded in sending past the stale lease threshold",
    () =>
      Effect.gen(function* () {
        const broadcasts = memoryBroadcastStore();
        const contacts = memoryContactStore();
        const conversations = memoryConversationStore();
        const sentTo: Array<string> = [];

        const layer = Layer.mergeAll(
          broadcasts.layer,
          contacts.layer,
          conversations.layer,
          makeBillingStub(),
          makePartnersStub(),
          makeGate((input) =>
            Effect.sync(() => {
              sentTo.push(input.platformConversationId);
              return { _tag: "Sent" as const, platformReplyId: `wamid-${sentTo.length}` };
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const store = yield* BroadcastStore;
          const t0 = at("2026-12-06T10:00:00Z");
          const c1 = ContactId.make("cnt-stale-1");
          const c2 = ContactId.make("cnt-stale-2");
          const c3 = ContactId.make("cnt-stale-3");
          yield* seedContact(c1, "wa-stale-1", t0);
          yield* seedContact(c2, "wa-stale-2", t0);
          yield* seedContact(c3, "wa-stale-3", t0);

          // Broadcast 1: stranded in "sending" with c1 stuck in "sending" and c2 still "pending"
          const bcPartial = BroadcastId.make("bcast-stranded-partial");
          yield* store.create({
            broadcastId: bcPartial,
            workspaceId: ws,
            socialAccountId: account,
            platform: "whatsapp",
            name: "Stranded Partial Broadcast",
            text: "Synthetic recovery text",
            template: { name: "promo_v1", language: "en_US" },
            tags: [],
            status: "sending",
            scheduledAt: t0,
            startedAt: t0,
            completedAt: null,
            createdAt: t0,
            updatedAt: t0,
          });
          yield* store.addRecipients(
            ws,
            bcPartial,
            [
              { contactId: c1, platformUserId: "wa-stale-1" },
              { contactId: c2, platformUserId: "wa-stale-2" },
            ],
            t0,
          );
          // Simulate crash right after claiming c1
          const claimedFirst = yield* store.claimRecipient(bcPartial, c1, t0);
          assert.strictEqual(claimedFirst, true);

          // Broadcast 2: stranded in "sending" with ONLY c3 stuck in "sending" (no pending left)
          const bcOnlySending = BroadcastId.make("bcast-stranded-only-sending");
          yield* store.create({
            broadcastId: bcOnlySending,
            workspaceId: ws,
            socialAccountId: account,
            platform: "whatsapp",
            name: "Stranded Single Recipient Broadcast",
            text: "Synthetic recovery text",
            template: { name: "promo_v1", language: "en_US" },
            tags: [],
            status: "sending",
            scheduledAt: t0,
            startedAt: t0,
            completedAt: null,
            createdAt: t0,
            updatedAt: t0,
          });
          yield* store.addRecipients(
            ws,
            bcOnlySending,
            [{ contactId: c3, platformUserId: "wa-stale-3" }],
            t0,
          );
          const claimedThird = yield* store.claimRecipient(bcOnlySending, c3, t0);
          assert.strictEqual(claimedThird, true);

          // Before lease expires (2 min): active broadcasts must NOT be reaped
          const earlyCount = yield* sweepBroadcasts(DateTime.addDuration(t0, Duration.minutes(2)));
          assert.strictEqual(earlyCount, 0);
          const partialBefore = yield* store.get(ws, bcPartial);
          assert.strictEqual(Option.getOrThrow(partialBefore).status, "sending");
          const onlySendingBefore = yield* store.get(ws, bcOnlySending);
          assert.strictEqual(Option.getOrThrow(onlySendingBefore).status, "sending");

          // After lease expires (10 min): sweepBroadcasts recovers both stranded broadcasts
          const recoveredCount = yield* sweepBroadcasts(
            DateTime.addDuration(t0, Duration.minutes(10)),
          );
          assert.strictEqual(recoveredCount, 2);

          // Broadcast 1: c1 settled as failed ("interrupted") — never double-sent; c2 delivered; broadcast completed
          const partialAfterOption = yield* store.get(ws, bcPartial);
          const partialAfter = Option.getOrThrow(partialAfterOption);
          assert.strictEqual(partialAfter.status, "completed");
          assert.strictEqual(partialAfter.counts.sending, 0);
          assert.strictEqual(partialAfter.counts.pending, 0);
          assert.strictEqual(partialAfter.counts.failed, 1);
          assert.strictEqual(partialAfter.counts.sent, 1);
          assert.deepStrictEqual(sentTo, ["wa-stale-2"]);

          const failedPage = yield* store.pageRecipients(
            ws,
            bcPartial,
            { status: "failed" },
            { after: Option.none(), take: 10 },
          );
          assert.strictEqual(failedPage.entries.length, 1);
          assert.strictEqual(failedPage.entries[0]?.contactId, c1);
          assert.strictEqual(failedPage.entries[0]?.failureReason, "interrupted");

          // Broadcast 2: c3 settled as failed ("interrupted") and broadcast finalized to "failed"
          const onlySendingAfterOption = yield* store.get(ws, bcOnlySending);
          const onlySendingAfter = Option.getOrThrow(onlySendingAfterOption);
          assert.strictEqual(onlySendingAfter.status, "failed");
          assert.strictEqual(onlySendingAfter.counts.sending, 0);
          assert.strictEqual(onlySendingAfter.counts.failed, 1);

          // Broadcast 3: already cancelled, with an orphaned "sending" recipient from a crashed worker
          const c4 = ContactId.make("cnt-stale-4");
          yield* seedContact(c4, "wa-stale-4", t0);
          const bcCancelledOrphan = BroadcastId.make("bcast-cancelled-orphan-recipient");
          yield* store.create({
            broadcastId: bcCancelledOrphan,
            workspaceId: ws,
            socialAccountId: account,
            platform: "whatsapp",
            name: "Cancelled With Orphan Recipient",
            text: "Synthetic cancelled text",
            template: { name: "promo_v1", language: "en_US" },
            tags: [],
            status: "cancelled",
            scheduledAt: null,
            startedAt: t0,
            completedAt: null,
            createdAt: t0,
            updatedAt: t0,
          });
          yield* store.addRecipients(
            ws,
            bcCancelledOrphan,
            [{ contactId: c4, platformUserId: "wa-stale-4" }],
            t0,
          );
          const claimedFourth = yield* store.claimRecipient(bcCancelledOrphan, c4, t0);
          assert.strictEqual(claimedFourth, true);

          yield* sweepBroadcasts(DateTime.addDuration(t0, Duration.minutes(10)));
          const cancelledAfterOption = yield* store.get(ws, bcCancelledOrphan);
          const cancelledAfter = Option.getOrThrow(cancelledAfterOption);
          assert.strictEqual(cancelledAfter.status, "cancelled");
          assert.strictEqual(cancelledAfter.counts.sending, 0);
          assert.strictEqual(cancelledAfter.counts.failed, 1);
        }).pipe(Effect.provide(layer));
      }),
    15_000,
  );

  it.live(
    "claims scheduled broadcasts atomically so concurrent executions never double-run",
    () =>
      Effect.gen(function* () {
        const broadcasts = memoryBroadcastStore();
        const contacts = memoryContactStore();
        const conversations = memoryConversationStore();
        const sentTo: Array<string> = [];
        const sendEntered = yield* Deferred.make<void>();
        const releaseSend = yield* Deferred.make<void>();

        const layer = Layer.mergeAll(
          broadcasts.layer,
          contacts.layer,
          conversations.layer,
          makeBillingStub(),
          makePartnersStub(),
          makeGate((input) =>
            Effect.gen(function* () {
              sentTo.push(input.platformConversationId);
              yield* Deferred.succeed(sendEntered, undefined);
              yield* Deferred.await(releaseSend);

              return { _tag: "Sent" as const, platformReplyId: `wamid-${sentTo.length}` };
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const store = yield* BroadcastStore;
          const t0 = at("2026-12-06T12:00:00Z");
          const bcId = BroadcastId.make("bcast-concurrent-claim");
          const c1 = ContactId.make("cnt-concurrent-1");
          yield* seedContact(c1, "wa-concurrent-1", t0);

          yield* store.create({
            broadcastId: bcId,
            workspaceId: ws,
            socialAccountId: account,
            platform: "whatsapp",
            name: "Concurrent Claim Broadcast",
            text: "Synthetic text",
            template: { name: "promo_v1", language: "en_US" },
            tags: [],
            status: "scheduled",
            scheduledAt: t0,
            startedAt: null,
            completedAt: null,
            createdAt: t0,
            updatedAt: t0,
          });
          yield* store.addRecipients(
            ws,
            bcId,
            [{ contactId: c1, platformUserId: "wa-concurrent-1" }],
            t0,
          );

          const first = yield* Effect.forkChild(executeBroadcast(ws, bcId, t0));
          yield* Deferred.await(sendEntered);

          // Concurrent second runner must NOT claim or re-execute the in-flight broadcast
          const secondResult = yield* executeBroadcast(ws, bcId, t0);
          assert.strictEqual(Option.getOrThrow(secondResult).status, "sending");
          assert.strictEqual(sentTo.length, 1);

          yield* Deferred.succeed(releaseSend, undefined);
          const firstResult = yield* Fiber.join(first);
          assert.strictEqual(Option.getOrThrow(firstResult).status, "completed");
          assert.deepStrictEqual(sentTo, ["wa-concurrent-1"]);
        }).pipe(Effect.provide(layer));
      }),
    15_000,
  );
});
