import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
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

/** Stale lease window after which a silent `"sending"` broadcast or recipient is reaped. */
export const broadcastSendingLease = Duration.minutes(5);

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
 * Runs delivery for a broadcast that has already been atomically claimed in `"sending"`
 * state (either via `claimBroadcast` or stale lease recovery via `claimStaleBroadcast`).
 */
const runClaimedBroadcast = Effect.fn("Peal.Inbox.runClaimedBroadcast")(function* (
  broadcast: BroadcastFact,
  now: DateTime.Utc,
) {
  const broadcastStore = yield* BroadcastStore;
  const contactStore = yield* ContactStore;
  const conversationStore = yield* ConversationStore;
  const billing = yield* BillingInternalApi.Client;
  const gate = yield* InboxGate;

  const { workspaceId, broadcastId } = broadcast;
  const currentAt = Effect.map(DateTime.now, (clockNow) =>
    DateTime.toEpochMillis(clockNow) > DateTime.toEpochMillis(now) ? clockNow : now,
  );

  const pending = yield* broadcastStore.listPendingRecipients(broadcastId);
  const customerId = yield* payerOf(workspaceId);
  const month = CalendarMonth.make(DateTime.formatIsoDateUtc(now).slice(0, 7));
  let stopped = false;

  const deliverOne = Effect.fn(function* (recipient: BroadcastRecipientFact) {
    if (stopped) return;

    const stepAt = yield* currentAt;
    const stillSending = yield* broadcastStore.heartbeatSending(workspaceId, broadcastId, stepAt);
    if (!stillSending) {
      stopped = true;
      return;
    }

    const claimed = yield* broadcastStore.claimRecipient(broadcastId, recipient.contactId, stepAt);
    if (!claimed) return;

    // 1. Live consent / opt-in gate (never message unsubscribed contacts).
    const contactOption = yield* contactStore.get(workspaceId, recipient.contactId);
    if (Option.isNone(contactOption) || !contactOption.value.isSubscribed) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "unsubscribed",
        at: yield* currentAt,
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
      windowOpen(
        windowOf(platform, lastFromOthersAt, false, false, outboundSinceLastInbound),
        stepAt,
      );

    if (platform === "whatsapp" && !hasOpenFreeformWindow && !hasTemplate) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "templateRequired",
        at: yield* currentAt,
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
    if (!windowOpen(effectiveWindow, stepAt)) {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "windowClosed",
        at: yield* currentAt,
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
        at: yield* currentAt,
      });
      return;
    }

    // Re-check cancellation & refresh heartbeat before claiming billing or sending externally.
    const sendAt = yield* currentAt;
    const activeBeforeSend = yield* broadcastStore.heartbeatSending(
      workspaceId,
      broadcastId,
      sendAt,
    );
    if (!activeBeforeSend) {
      stopped = true;
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "skipped",
        reason: "cancelled",
        at: sendAt,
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
        at: yield* currentAt,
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
                at: sendAt,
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
            startedAt: sendAt,
          });
        }),
      )
      .pipe(Effect.result);

    const settledAt = yield* currentAt;

    if (sendResult._tag === "Failure") {
      yield* releaseMeter();
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "failed",
        reason: sendResult.failure.reason,
        at: settledAt,
      });
    } else if (sendResult.success._tag === "Sent") {
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "sent",
        platformMessageId: sendResult.success.platformReplyId,
        at: settledAt,
      });
    } else {
      // Unconfirmed: message may have landed, keep billing unit claimed.
      yield* broadcastStore.settleRecipient(broadcastId, recipient.contactId, {
        status: "failed",
        reason: sendResult.success.reason,
        at: settledAt,
      });
    }

    const activeAfter = yield* broadcastStore.heartbeatSending(workspaceId, broadcastId, settledAt);
    if (!activeAfter) {
      stopped = true;
    }
  });

  yield* Effect.forEach(pending, deliverOne, {
    concurrency: broadcastFanoutConcurrency,
    discard: true,
  });

  const afterOption = yield* broadcastStore.get(workspaceId, broadcastId);
  if (Option.isNone(afterOption)) return Option.none<BroadcastFact>();
  if (afterOption.value.status !== "sending") return afterOption;

  const finalCounts = afterOption.value.counts;
  // Do not finalize while another recipient is still actively in `"sending"`.
  if (finalCounts.sending > 0) return afterOption;

  const finalStatus =
    finalCounts.sent === 0 && finalCounts.failed > 0 ? ("failed" as const) : ("completed" as const);
  const finalizeAt = yield* currentAt;
  const finalized = yield* broadcastStore.setStatus(workspaceId, broadcastId, finalStatus, {
    expectedStatuses: ["sending"],
    completedAt: finalizeAt,
    at: finalizeAt,
  });
  if (Option.isSome(finalized)) return finalized;
  return yield* broadcastStore.get(workspaceId, broadcastId);
});

/**
 * Executes a single broadcast with:
 * - Atomic broadcast claim (`claimBroadcast` draft|scheduled -> sending) and CAS
 *   finalization (`sending -> completed | failed`), so concurrent sweeps never
 *   double-execute and a concurrent cancel is never overwritten.
 * - Atomic per-recipient idempotency (`claimRecipient` pending -> sending), so
 *   re-runs or retries never double-message a contact.
 * - Live opt-in consent check (`contact.isSubscribed === true`).
 * - Platform messaging compliance (WhatsApp approved template required outside
 *   24h window; Meta 24h window; TikTok 48h/10-msg window).
 * - Accurate `outboundMessages` metering via billing `ClaimUsage` (idempotent
 *   per `broadcast:${broadcastId}:${contactId}`, released via `ReturnUsage` if
 *   refused before send).
 * - Bounded concurrency fanout (`concurrency = 4`) with lease heartbeats.
 */
export const executeBroadcast = Effect.fn("Peal.Inbox.executeBroadcast")(function* (
  workspaceId: WorkspaceId,
  broadcastId: BroadcastId,
  now: DateTime.Utc,
) {
  const broadcastStore = yield* BroadcastStore;
  const claimed = yield* broadcastStore.claimBroadcast(workspaceId, broadcastId, now);
  if (Option.isNone(claimed)) {
    return yield* broadcastStore.get(workspaceId, broadcastId);
  }
  return yield* runClaimedBroadcast(claimed.value, now);
});

/**
 * Runs due scheduled broadcasts (`scheduledAt <= now`) and recovers broadcasts
 * or recipients stranded in `"sending"` past `broadcastSendingLease`.
 */
export const sweepBroadcasts = Effect.fn("Peal.Inbox.sweepBroadcasts")(function* (
  now: DateTime.Utc,
) {
  const broadcastStore = yield* BroadcastStore;
  const staleBefore = DateTime.subtractDuration(now, broadcastSendingLease);
  let processed = 0;

  // 1. Recover broadcasts stranded in `"sending"` past the lease window.
  const stale = yield* broadcastStore.staleSending(staleBefore, 20);
  for (const broadcast of stale) {
    const reclaimed = yield* broadcastStore.claimStaleBroadcast(
      broadcast.workspaceId,
      broadcast.broadcastId,
      staleBefore,
      now,
    );
    if (Option.isNone(reclaimed)) continue;
    yield* broadcastStore.failStaleRecipients(
      staleBefore,
      "interrupted",
      now,
      broadcast.broadcastId,
    );
    yield* runClaimedBroadcast(reclaimed.value, now);
    processed += 1;
  }

  // 2. Settle any orphaned `"sending"` recipients whose broadcast was already cancelled/settled.
  yield* broadcastStore.failStaleRecipients(staleBefore, "interrupted", now);

  // 3. Claim and run due scheduled broadcasts atomically.
  const due = yield* broadcastStore.dueScheduled(now, 20);
  for (const broadcast of due) {
    const claimed = yield* broadcastStore.claimBroadcast(
      broadcast.workspaceId,
      broadcast.broadcastId,
      now,
    );
    if (Option.isNone(claimed)) continue;
    yield* runClaimedBroadcast(claimed.value, now);
    processed += 1;
  }

  return processed;
});
