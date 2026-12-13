import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type { Kind as NoticeKind } from "peal-domain-notifications/Notice/Kind";
import type { SettledRound } from "peal-domain-publishing/Post/Webhooks";
import {
  type CatalogueEventName,
  makeEvent,
  safeToken,
  workspaceEnvelope,
  workspaceGroupIdentify,
} from "./Catalogue.ts";
import type { PostHogSessionId, ProductSurface } from "./Correlation.ts";
import { ProductAnalytics } from "./ProductAnalytics.ts";
import { type GroupIdentifyEvent, type ProductEvent, workspaceSubject } from "./ProductEvent.ts";

/**
 * Maps high-signal audited member commands (`<domain>.<command>`) to their
 * canonical append-only catalogue event name. Commands outside this map emit
 * `domain_command_executed` on success so all 15 member-facing domains are
 * covered 1:1 without event-volume multiplication.
 */
const commandLifecycleEvent = new Map<string, CatalogueEventName>([
  // Access
  ["access.createWorkspace", "workspace_created"],
  ["access.deleteWorkspace", "workspace_deleted"],
  ["access.invite", "member_invited"],
  ["access.inviteMember", "member_invited"],
  ["access.acceptInvitation", "member_joined"],
  ["access.createKey", "api_key_created"],
  ["access.issueApiKey", "api_key_created"],
  ["access.revokeKey", "api_key_revoked"],
  ["access.revokeApiKey", "api_key_revoked"],
  // Publishing
  ["publishing.createPost", "post_created"],
  ["publishing.sendPost", "post_created"],
  ["publishing.schedulePost", "post_scheduled"],
  // Short links
  ["shortLinks.createLink", "short_link_created"],
  // Webhooks
  ["webhooks.createEndpoint", "webhook_endpoint_created"],
  // Ads
  ["ads.requestBoost", "ad_boost_requested"],
  ["ads.stopBoost", "ad_boost_stopped"],
  // Inbox
  ["inbox.sendBroadcast", "inbox_broadcast_sent"],
  // AI assistant & agent
  ["assistant.requestGeneration", "assistant_generation_completed"],
  ["assistant.generate", "assistant_generation_completed"],
  ["assistant.make", "assistant_generation_completed"],
  ["agent.sendMessage", "agent_message_sent"],
]);

const billingLimitRejections: ReadonlySet<string> = new Set([
  "NoPlace",
  "PaymentRequired",
  "AllowanceReached",
]);

/** Safe helper: sends one or more events through `ProductAnalytics` when available in context. */
export const emitProductEvents = (
  events: ReadonlyArray<ProductEvent>,
  groupIdentifies: ReadonlyArray<GroupIdentifyEvent> = [],
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const analytics = yield* Effect.serviceOption(ProductAnalytics);
    if (Option.isNone(analytics) || !analytics.value.enabled) return;
    for (const event of events) {
      yield* analytics.value.capture(event);
    }
    for (const group of groupIdentifies) {
      yield* analytics.value.identifyGroup(group);
    }
  });

export interface AuditedCommandProductEvents {
  readonly events: ReadonlyArray<ProductEvent>;
  readonly groups: ReadonlyArray<GroupIdentifyEvent>;
}

/**
 * Builds the canonical product event(s) (and optional `$groupidentify`) for
 * one audited member command across all 15 hosted member APIs.
 */
export const eventsForAuditedCommand = (input: {
  readonly action: string;
  readonly succeeded: boolean;
  readonly reason: string | null;
  readonly workspaceId: string;
  readonly billingAccountId?: string | undefined;
  readonly actorKind: "user" | "api_key" | "oauth" | "partner_key";
  readonly userId: string | undefined;
  readonly surface: ProductSurface;
  readonly sessionId: PostHogSessionId | undefined;
  readonly commandId: string;
  readonly eventId: string;
}): AuditedCommandProductEvents => {
  const [rawDomain = "unknown", rawOperation = "unknown"] = input.action.split(".");
  const domain = safeToken(rawDomain);
  const operation = safeToken(rawOperation);
  const distinctId =
    input.actorKind === "user" || input.actorKind === "oauth"
      ? (input.userId ?? workspaceSubject(input.workspaceId))
      : workspaceSubject(input.workspaceId);

  const envelope = {
    distinctId,
    workspaceId: input.workspaceId,
    billingAccountId: input.billingAccountId ?? input.workspaceId,
    eventId: `cmd:${input.eventId}`,
    commandId: safeToken(input.commandId),
    surface: input.surface,
    sessionId: input.sessionId,
  };

  if (!input.succeeded) {
    const reason = safeToken(input.reason, "unknown");
    const events: Array<ProductEvent> = [
      makeEvent("domain_command_rejected", envelope, {
        domain,
        operation,
        action: safeToken(input.action),
        reason,
        actor_kind: input.actorKind,
      }),
    ];
    if (input.reason !== null && billingLimitRejections.has(input.reason)) {
      events.push(
        makeEvent(
          "billing_limit_reached",
          { ...envelope, eventId: `limit:${input.eventId}` },
          { domain, operation, reason },
        ),
      );
    }
    return { events, groups: [] };
  }

  const lifecycle = commandLifecycleEvent.get(input.action);
  const event = makeEvent(lifecycle ?? "domain_command_executed", envelope, {
    domain,
    operation,
    action: safeToken(input.action),
    actor_kind: input.actorKind,
  });

  const groups: Array<GroupIdentifyEvent> =
    input.action === "access.createWorkspace"
      ? [
          workspaceGroupIdentify({
            workspaceId: input.workspaceId,
            billingAccountId: input.billingAccountId ?? input.workspaceId,
            plan: "free",
            billingStanding: "free",
            seatCount: 1,
            eventId: `ws-created:${input.workspaceId}`,
          }),
        ]
      : [];

  return { events: [event], groups };
};

const stringField = <T extends Readonly<Record<string, unknown>>>(
  data: T,
  key: string,
): string | undefined => {
  const value = data[key];
  return Predicate.isString(value) && value !== "" ? value : undefined;
};

const numberField = <T extends Readonly<Record<string, unknown>>>(
  data: T,
  key: string,
): number | undefined => {
  const value = data[key];
  return Predicate.isNumber(value) && Number.isFinite(value) ? value : undefined;
};

const booleanField = <T extends Readonly<Record<string, unknown>>>(
  data: T,
  key: string,
): boolean | undefined => {
  const value = data[key];
  return Predicate.isBoolean(value) ? value : undefined;
};

/**
 * Maps a cross-domain webhook fact (`Webhooks/Publish.ts`) into canonical
 * product analytics events using deterministic `eventId` deduplication.
 * Never reads free-text content, permalinks, handles, or URLs.
 */
export const eventsForWebhookFact = <T extends Readonly<Record<string, unknown>>>(fact: {
  readonly eventId: string;
  readonly workspaceId: string;
  readonly type: string;
  readonly data: T;
}): ReadonlyArray<ProductEvent> => {
  const env = workspaceEnvelope({
    workspaceId: fact.workspaceId,
    eventId: `fact:${fact.eventId}`,
    surface: "internal",
  });

  const boostStopped = (): ReadonlyArray<ProductEvent> => [
    makeEvent("ad_boost_stopped", env, {
      state: safeToken(stringField(fact.data, "state") ?? fact.type.slice("boost.".length)),
      reason: safeToken(stringField(fact.data, "reason"), "none"),
    }),
  ];
  const inboxReplySent = (): ReadonlyArray<ProductEvent> => [
    makeEvent("inbox_reply_sent", env, {
      kind: safeToken(fact.type.replace(".", "_")),
    }),
  ];
  const handlers: ReadonlyMap<string, () => ReadonlyArray<ProductEvent>> = new Map([
    [
      "social_account.connected",
      () => [
        makeEvent("social_account_connected", env, {
          platform: safeToken(stringField(fact.data, "platform")),
          reconnected: booleanField(fact.data, "reconnected") ?? false,
        }),
      ],
    ],
    [
      "social_account.disconnected",
      () => [
        makeEvent("social_account_disconnected", env, {
          platform: safeToken(stringField(fact.data, "platform")),
        }),
      ],
    ],
    [
      "social_account.reconnect_needed",
      () => [
        makeEvent("social_account_reconnect_needed", env, {
          platform: safeToken(stringField(fact.data, "platform")),
        }),
      ],
    ],
    [
      "social_account.expiring",
      () => [
        makeEvent("social_account_expiring", env, {
          platform: safeToken(stringField(fact.data, "platform")),
        }),
      ],
    ],
    [
      "post.scheduled",
      () => {
        const targets = Array.isArray(fact.data["targets"])
          ? fact.data["targets"].length
          : undefined;
        return [makeEvent("post_scheduled", env, { target_count: targets })];
      },
    ],
    [
      "post.unpublished",
      () => [
        makeEvent("post_unpublished", env, {
          platform: safeToken(stringField(fact.data, "platform")),
          already_gone: booleanField(fact.data, "alreadyGone") ?? false,
        }),
      ],
    ],
    [
      "post.edited",
      () => [
        makeEvent("post_edited", env, {
          platform: safeToken(stringField(fact.data, "platform")),
        }),
      ],
    ],
    ["post.approval_requested", () => [makeEvent("post_approval_requested", env, {})]],
    [
      "post.approved",
      () => [
        makeEvent("post_approved", env, {
          late: booleanField(fact.data, "late") ?? false,
        }),
      ],
    ],
    ["post.changes_requested", () => [makeEvent("post_changes_requested", env, {})]],
    [
      "media.ready",
      () => [
        makeEvent("media_uploaded", env, {
          media_kind: safeToken(stringField(fact.data, "contentType")?.split("/")[0]),
        }),
      ],
    ],
    [
      "media.failed",
      () => [
        makeEvent("media_failed", env, {
          reason: safeToken(stringField(fact.data, "reason")),
        }),
      ],
    ],
    [
      "article.published",
      () => [
        makeEvent("blog_article_published", env, {
          platform: safeToken(stringField(fact.data, "platform")),
          site_status: safeToken(stringField(fact.data, "siteStatus")),
        }),
      ],
    ],
    [
      "article.failed",
      () => [
        makeEvent("post_publish_failed", env, {
          platform: safeToken(stringField(fact.data, "platform")),
          reason: safeToken(stringField(fact.data, "code") ?? stringField(fact.data, "reason")),
          kind: "article",
        }),
      ],
    ],
    [
      "analytics.synced",
      () => [
        makeEvent("analytics_synced", env, {
          platform: safeToken(stringField(fact.data, "platform")),
          kind: safeToken(stringField(fact.data, "kind")),
        }),
      ],
    ],
    [
      "boost.started",
      () => [
        makeEvent("ad_boost_requested", env, {
          state: "started",
          currency: safeToken(stringField(fact.data, "currency")),
          budget: numberField(fact.data, "budget"),
        }),
      ],
    ],
    ["boost.stopped", boostStopped],
    ["boost.ended", boostStopped],
    ["boost.failed", boostStopped],
    ["comment.replied", inboxReplySent],
    ["review.replied", inboxReplySent],
    ["message.sent", inboxReplySent],
  ]);

  const handler = handlers.get(fact.type);
  if (handler !== undefined) return handler();
  if (fact.type.startsWith("automation.")) {
    return [
      makeEvent("automation_triggered", env, {
        event_type: safeToken(fact.type),
      }),
    ];
  }
  return [];
};

/** Maps one settled publishing target round (`Publishing/Reactions.ts`) into a canonical event. */
export const eventForSettledRound = (
  round: SettledRound,
  platform: string | null,
): Option.Option<ProductEvent> => {
  const env = workspaceEnvelope({
    workspaceId: round.workspaceId,
    eventId: `round:${round.eventId}`,
    surface: "internal",
  });
  const base = {
    platform: safeToken(platform),
    round: round.round,
    parts_count: round.parts.count,
    parts_live: round.parts.live,
  };
  return Match.value(round.settlement).pipe(
    Match.withReturnType<Option.Option<ProductEvent>>(),
    Match.tagsExhaustive({
      Published: () => Option.some(makeEvent("post_published", env, base)),
      Failed: (failed) =>
        Option.some(
          makeEvent("post_publish_failed", env, {
            ...base,
            reason: safeToken(failed.reason),
          }),
        ),
      Unconfirmed: (unconfirmed) =>
        Option.some(
          makeEvent("post_unconfirmed", env, {
            ...base,
            reason: safeToken(unconfirmed.reason),
          }),
        ),
      Cancelled: () => Option.none(),
    }),
  );
};

/** Maps high-signal workspace notices (`Notifications/Issue.ts`) into canonical events. */
export const eventForNotice = (input: {
  readonly noticeId: string;
  readonly workspaceId: string;
  readonly kind: NoticeKind;
}): Option.Option<ProductEvent> => {
  const env = workspaceEnvelope({
    workspaceId: input.workspaceId,
    eventId: `notice:${input.noticeId}`,
    surface: "internal",
  });
  return Match.value(input.kind).pipe(
    Match.withReturnType<Option.Option<ProductEvent>>(),
    Match.tags({
      WebhookDeliveriesFailing: () =>
        Option.some(makeEvent("webhook_delivery_failed", env, { status: "failing" })),
      WebhookEndpointDisabled: (disabled) =>
        Option.some(
          makeEvent("webhook_delivery_failed", env, {
            status: "disabled",
            reason: safeToken(disabled.reason),
          }),
        ),
      AllowanceReached: (reached) =>
        Option.some(
          makeEvent("billing_limit_reached", env, {
            meter: safeToken(reached.meter),
            allowed: reached.allowed,
          }),
        ),
      SpendCapUsed: (used) =>
        Option.some(
          makeEvent("billing_spend_cap_used", env, {
            group: safeToken(used.group),
            cap_cents: used.cap,
            percent: used.percent,
          }),
        ),
      SubscriptionCancelled: (cancelled) =>
        Option.some(
          makeEvent("billing_contract_cancelled", env, {
            plan: safeToken(cancelled.plan),
          }),
        ),
      SubscriptionWithdrawn: (withdrawn) =>
        Option.some(
          makeEvent("billing_contract_withdrawn", env, {
            plan: safeToken(withdrawn.plan),
            refunded: withdrawn.refunded !== null,
            refund_amount_cents: withdrawn.refunded?.amount,
            currency:
              withdrawn.refunded === null ? undefined : safeToken(withdrawn.refunded.currency),
          }),
        ),
    }),
    Match.orElse(() => Option.none()),
  );
};
