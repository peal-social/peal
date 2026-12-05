import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import type { BroadcastId } from "peal-domain-inbox/Broadcast/Broadcast.id";
import {
  type BroadcastFact,
  type BroadcastRecipientFact,
  BroadcastStore,
} from "peal-domain-inbox/Broadcast/BroadcastStore";
import { ContactStore } from "peal-domain-inbox/Contact/ContactStore";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import {
  outboundInitiationAllowed,
  type Platform,
  windowOf,
  windowOpen,
} from "peal-domain-inbox/Platform";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { payerOf } from "../Billing/Payers.ts";
import { InboxGate } from "./GateLive.ts";
import { InboxRefused } from "./InboxPlatforms.ts";

/** Bounded concurrency for rate-limited broadcast fanout. */
const broadcastFanoutConcurrency = 4;

const findConversationForRecipient = Effect.fn(function* (
  workspaceId: WorkspaceId,
  broadcast: BroadcastFact,
  platformUserId: string,
) {
  const conversations = yield* ConversationStore;
  const page = yield* conversations.page(
    workspaceId,
    {
      socialAccountId: broadcast.socialAccountId,
      participantKeys: [`${broadcast.platform}:${platformUserId}`],
    },
    { after: Option.none(), take: 1 },
  );
  const first = page.entries[0];
  if (first === undefined) return null;
  const facts = yield* conversations.facts(first.conversationId);
  return Option.getOrNull(facts);
});

/**
 * Executes a single broadcast with:
 * - Atomic per-recipient idempotency (`claimRecipient` pending -> sending), so
 *   re-runs or retries never double-message a contact.
 * - Live opt-in consent check (`contact.isSubscribed === true`).
 * - Platform messaging compliance (WhatsApp approved template required outside
 *   24h window; Meta 24h window; TikTok 48h/10-msg window).
 * - Accurate `outboundMessages` metering via billing `ClaimUsage` (idempotent
 *   per `broadcast:${broadcastId}:${contactId}`, released via `ReturnUsage` if
 *   refused before send).
 * - Bounded concurrency fanout (`concurrency = 4`).
 */
export const executeBroadcast = Effect.fn("Peal.Inbox.executeBroadcast")(function* (
  workspaceId: WorkspaceId,
  broadcastId: BroadcastId,
  now: DateTime.Utc,
) {
  const broadcastStore = yield* BroadcastStore;
  const contactStore = yield* ContactStore;
  const conversationStore = yield* ConversationStore;
  const billing = yield* BillingInternalApi.Client;
  const gate = yield* InboxGate;

  const initialOption = yield* broadcastStore.get(workspaceId, broadcastId);
  if (Option.isNone(initialOption)) return Option.none<BroadcastFact>();
  const broadcast = initialOption.value;
  if (
    broadcast.status === "completed" ||
    broadcast.status === "cancelled" ||
    broadcast.status === "failed"
  ) {
    return Option.some(broadcast);
  }

  yield* broadcastStore.setStatus(workspaceId, broadcastId, "sending", {
    startedAt: broadcast.startedAt ?? now,
    at: now,
  });

  const pending = yield* broadcastStore.listPendingRecipients(broadcastId);
  const customerId = yield* payerOf(workspaceId);
  const month = CalendarMonth.make(DateTime.formatIsoDateUtc(now).slice(0, 7));

  const deliverOne = Effect.fn(function* (recipient: BroadcastRecipientFact) {
    const claimed = yield* broadcastStore.claimRecipient(broadcastId, recipient.contactId, now);
    if (!claimed) return;

    // 1. Live consent / opt-in gate (never message unsubscribed contacts).
    const contactOption = yield* contactStore.get(workspaceId, recipient.contactId);
    if (Option.isNone(contactOption) || !contactOption.value.isSubscribed) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "unsubscribed",
        at: now,
      });
      return;
    }

    // 2. Platform compliance check (WhatsApp templates, Meta 24h window, TikTok 48h/10-msg cap).
    const conv = yield* findConversationForRecipient(
      workspaceId,
      broadcast,
      recipient.platformUserId,
    );
    const platform: Platform = broadcast.platform;
    const hasTemplate = broadcast.template != null;
    const lastFromOthersAt = conv?.lastFromOthersAt ?? null;
    const outboundSinceLastInbound = conv?.outboundSinceLastInbound ?? 0;
    const hasOpenFreeformWindow =
      lastFromOthersAt !== null &&
      windowOpen(windowOf(platform, lastFromOthersAt, false, false, outboundSinceLastInbound), now);

    if (platform === "whatsapp" && !hasOpenFreeformWindow && !hasTemplate) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "templateRequired",
        at: now,
      });
      return;
    }
    const effectiveWindow = windowOf(
      platform,
      lastFromOthersAt,
      false,
      hasTemplate,
      outboundSinceLastInbound,
    );
    if (!windowOpen(effectiveWindow, now)) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "windowClosed",
        at: now,
      });
      return;
    }
    if (
      conv === null &&
      !outboundInitiationAllowed(platform) &&
      !(platform === "whatsapp" && hasTemplate)
    ) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "windowClosed",
        at: now,
      });
      return;
    }

    // 3. Accurate idempotent `outboundMessages` metering.
    const claimId = `broadcast:${broadcastId}:${recipient.contactId}`;
    const usagePayload = {
      workspaceId,
      customerId,
      month,
      meter: "outboundMessages" as const,
      units: 1,
    };
    const metered = yield* billing.ClaimUsage(usagePayload, { commandId: claimId }).pipe(
      Effect.as(true),
      Effect.catchTags({
        LimitReached: () => Effect.succeed(false),
      }),
      Effect.orDie,
    );
    if (!metered) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "failed",
        reason: "limitReached",
        at: now,
      });
      return;
    }

    const releaseMeter = () =>
      billing
        .ReturnUsage(usagePayload, { commandId: `${claimId}:return` })
        .pipe(Effect.catch(() => Effect.void));

    // 4. Send through InboxGate with deterministic per-recipient idempotency key.
    const sendResult = yield* gate
      .through(broadcast.socialAccountId, ({ adapter, secret }) =>
        Effect.gen(function* () {
          if (adapter.messages === undefined) {
            return yield* InboxRefused.make({ reason: "platformUnavailable" });
          }
          let platformConversationId = conv?.platformConversationId ?? null;
          if (platformConversationId === null) {
            if (adapter.messages.openConversation !== undefined) {
              const opened = yield* adapter.messages.openConversation({
                secret,
                participantId: recipient.platformUserId,
              });
              platformConversationId = opened.platformConversationId;
              yield* conversationStore.upsertOutbound({
                conversationId: ConversationId.make(
                  `${broadcast.socialAccountId}/${platformConversationId}`,
                ),
                workspaceId,
                socialAccountId: broadcast.socialAccountId,
                platform,
                platformConversationId,
                participants: [opened.participant],
                at: now,
              });
            } else {
              platformConversationId = recipient.platformUserId;
            }
          }
          return yield* adapter.messages.send({
            secret,
            platformConversationId,
            text: broadcast.text,
            ...(broadcast.template == null ? {} : { template: broadcast.template }),
            idempotencyKey: claimId,
            startedAt: now,
          });
        }),
      )
      .pipe(Effect.result);

    if (sendResult._tag === "Failure") {
      yield* releaseMeter();
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "failed",
        reason: sendResult.failure.reason,
        at: now,
      });
      return;
    }

    if (sendResult.success._tag === "Sent") {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "sent",
        platformMessageId: sendResult.success.platformReplyId,
        at: now,
      });
      return;
    }

    // Unconfirmed: message may have landed, keep billing unit claimed.
    yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
      status: "failed",
      reason: sendResult.success.reason,
      at: now,
    });
  });

  yield* Effect.forEach(pending, deliverOne, {
    concurrency: broadcastFanoutConcurrency,
    discard: true,
  });

  const afterOption = yield* broadcastStore.get(workspaceId, broadcastId);
  if (Option.isNone(afterOption)) return Option.none<BroadcastFact>();
  const finalCounts = afterOption.value.counts;
  const finalStatus =
    finalCounts.sent === 0 && finalCounts.failed > 0 ? ("failed" as const) : ("completed" as const);
  return yield* broadcastStore.setStatus(workspaceId, broadcastId, finalStatus, {
    completedAt: now,
    at: now,
  });
});

/** Runs due scheduled broadcasts (`scheduledAt <= now`). */
export const sweepBroadcasts = Effect.fn("Peal.Inbox.sweepBroadcasts")(function* (
  now: DateTime.Utc,
) {
  const broadcastStore = yield* BroadcastStore;
  const due = yield* broadcastStore.dueScheduled(now, 20);
  for (const broadcast of due) {
    yield* executeBroadcast(broadcast.workspaceId, broadcast.broadcastId, now);
  }
  return due.length;
});
