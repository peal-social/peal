import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

type ConnectionAliasEventType = Extract<SubscribableEventType, `connection.${string}`>;

/** All canonical webhook event types offered when creating a new webhook endpoint. */
type CanonicalWebhookEventType = Exclude<SubscribableEventType, ConnectionAliasEventType>;

type WebhookEventGroupId =
  | "posts"
  | "reviews"
  | "socialAccounts"
  | "media"
  | "adChanges"
  | "analytics";

interface WebhookEventOption {
  readonly eventType: CanonicalWebhookEventType;
  readonly group: WebhookEventGroupId;
  readonly label: string;
}

interface WebhookEventGroup {
  readonly events: readonly WebhookEventOption[];
  readonly id: WebhookEventGroupId;
  readonly label: string;
}

const isCanonicalWebhookEvent = (
  eventType: SubscribableEventType,
): eventType is CanonicalWebhookEventType => !eventType.startsWith("connection.");

const canonicalEventMeta: Readonly<
  Record<
    CanonicalWebhookEventType,
    {
      readonly group: WebhookEventGroupId;
      readonly label: string;
    }
  >
> = {
  "ad_change.approved": { group: "adChanges", label: "Ad change approved" },
  "ad_change.failed": { group: "adChanges", label: "Ad change failed" },
  "ad_change.proposed": { group: "adChanges", label: "Ad change proposed" },
  "ad_change.rejected": { group: "adChanges", label: "Ad change rejected" },
  "ad_change.rolled_back": { group: "adChanges", label: "Ad change rolled back" },
  "ad_change.updated": { group: "adChanges", label: "Ad change updated" },
  "ad_change.verified": { group: "adChanges", label: "Ad change verified" },
  "analytics.synced": { group: "analytics", label: "Analytics synced" },
  "media.ready": { group: "media", label: "Media ready" },
  "post.failed": { group: "posts", label: "Post failed" },
  "post.finished": { group: "posts", label: "Post finished" },
  "post.partial": { group: "posts", label: "Post partially published" },
  "post.published": { group: "posts", label: "Post published" },
  "post.scheduled": { group: "posts", label: "Post scheduled" },
  "post.unconfirmed": { group: "posts", label: "Post unconfirmed" },
  "review.batch_created": { group: "reviews", label: "Review batch created" },
  "review.decision_recorded": { group: "reviews", label: "Answer sent" },
  "social_account.connected": { group: "socialAccounts", label: "Account connected" },
  "social_account.disconnected": { group: "socialAccounts", label: "Account disconnected" },
  "social_account.reconnect_required": { group: "socialAccounts", label: "Reconnect required" },
};

const legacyAliasLabels: Readonly<Record<ConnectionAliasEventType, string>> = {
  "connection.connected": "Account connected (legacy alias for social_account.connected)",
  "connection.reauth_required":
    "Reconnect required (legacy alias for social_account.reconnect_required)",
  "connection.revoked": "Account disconnected (legacy alias for social_account.disconnected)",
};

const groupDefinitions: readonly {
  readonly id: WebhookEventGroupId;
  readonly label: string;
}[] = [
  { id: "posts", label: "Posts" },
  { id: "reviews", label: "Reviews" },
  { id: "socialAccounts", label: "Social accounts" },
  { id: "media", label: "Media" },
  { id: "adChanges", label: "Ad changes" },
  { id: "analytics", label: "Analytics" },
];

/** Default webhook event types selected when opening the Create Webhook modal. */
export const defaultWebhookEvents: readonly SubscribableEventType[] = [
  "post.published",
  "post.failed",
  "social_account.reconnect_required",
];

/** Ordered canonical subscribable events derived from `SubscribableEventType.literals` (excluding `connection.*` aliases). */
export const allWebhookEvents: readonly CanonicalWebhookEventType[] =
  SubscribableEventType.literals.filter(isCanonicalWebhookEvent);

/** Grouped canonical webhook events for the Create Webhook modal picker. */
export const webhookEventGroups: readonly WebhookEventGroup[] = groupDefinitions.map((group) => ({
  events: pipe(
    allWebhookEvents,
    Array.filter((eventType) => canonicalEventMeta[eventType].group === group.id),
    Array.map((eventType) => ({
      eventType,
      group: group.id,
      label: canonicalEventMeta[eventType].label,
    })),
  ),
  id: group.id,
  label: group.label,
}));

/** Human-readable tooltip label for any subscribed webhook event, including legacy `connection.*` aliases. */
export const webhookEventLabel = (eventName: string): string => {
  const maybeEventType = Schema.decodeUnknownOption(SubscribableEventType)(eventName);
  if (Option.isNone(maybeEventType)) {
    return eventName;
  }

  const eventType = maybeEventType.value;
  if (isCanonicalWebhookEvent(eventType)) {
    return canonicalEventMeta[eventType].label;
  }

  return legacyAliasLabels[eventType];
};
