import * as Schema from "effect/Schema";
import type { PostHogSessionId, ProductSurface, TraceId } from "./Correlation.ts";
import { type GroupIdentifyEvent, type ProductEvent, workspaceSubject } from "./ProductEvent.ts";

const accessEventNames = [
  "user_signed_up",
  "workspace_created",
  "workspace_deleted",
  "member_invited",
  "member_joined",
  "api_key_created",
  "api_key_revoked",
  "oauth_app_authorized",
] as const;

const socialAccountEventNames = [
  "social_account_connected",
  "social_account_disconnected",
  "social_account_reconnect_needed",
  "social_account_expiring",
] as const;

const publishingEventNames = [
  "post_created",
  "post_scheduled",
  "post_published",
  "post_publish_failed",
  "post_unconfirmed",
  "post_unpublished",
  "post_edited",
  "post_approval_requested",
  "post_approved",
  "post_changes_requested",
] as const;

const mediaEventNames = ["media_uploaded", "media_failed"] as const;

const billingEventNames = [
  "billing_checkout_opened",
  "billing_portal_opened",
  "billing_subscription_changed",
  "billing_invoice_paid",
  "billing_payment_failed",
  "billing_refund_recorded",
  "billing_refund_failed",
  "billing_credit_problem",
  "billing_meter_reported",
  "billing_meter_error",
  "billing_limit_reached",
  "billing_spend_cap_used",
  "billing_contract_cancelled",
  "billing_contract_withdrawn",
] as const;

const engagementEventNames = [
  "inbox_reply_sent",
  "inbox_broadcast_sent",
  "analytics_synced",
  "ad_boost_requested",
  "ad_boost_stopped",
  "blog_article_published",
  "short_link_created",
  "short_link_clicked",
  "webhook_endpoint_created",
  "webhook_delivery_failed",
  "automation_triggered",
  "assistant_generation_completed",
  "agent_message_sent",
  "notification_sent",
] as const;

const observabilityEventNames = [
  "domain_command_executed",
  "domain_command_rejected",
  "rate_limit_hit",
  "client_error_reported",
] as const;

/**
 * Append-only catalogue of canonical server-side product event names.
 * Persisted in PostHog and referenced by dashboards, HogQL views, and
 * correlation tests: add new names, never rename existing ones.
 */
export const catalogueEventNames = [
  ...accessEventNames,
  ...socialAccountEventNames,
  ...publishingEventNames,
  ...mediaEventNames,
  ...billingEventNames,
  ...engagementEventNames,
  ...observabilityEventNames,
] as const;

const CatalogueEventName = Schema.Literals(catalogueEventNames);
export type CatalogueEventName = typeof CatalogueEventName.Type;

export const catalogueEventNameSet: ReadonlySet<string> = new Set(catalogueEventNames);

/** Shared correlation envelope accepted by every typed catalogue constructor. */
export interface EventEnvelope {
  readonly distinctId: string;
  readonly workspaceId?: string | undefined;
  readonly billingAccountId?: string | undefined;
  readonly eventId?: string | undefined;
  readonly sessionId?: PostHogSessionId | undefined;
  readonly traceId?: TraceId | undefined;
  readonly commandId?: string | undefined;
  readonly surface?: ProductSurface | undefined;
}

const optionalGroups = (
  workspaceId: string | undefined,
  billingAccountId: string | undefined,
): ProductEvent["groups"] => {
  if (workspaceId === undefined && billingAccountId === undefined) return undefined;
  return {
    ...(workspaceId === undefined ? {} : { workspace: workspaceId }),
    ...(billingAccountId === undefined ? {} : { billing_account: billingAccountId }),
  };
};

/**
 * Builds a canonical {@link ProductEvent} with validated correlation fields.
 * Strip undefined optional fields so `Schema.Struct` optionalKey decoding
 * always receives exact keys.
 */
export const makeEvent = (
  name: CatalogueEventName,
  envelope: EventEnvelope,
  properties: Readonly<Record<string, string | number | boolean | undefined>>,
): ProductEvent => {
  const cleanProperties: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value !== undefined) cleanProperties[key] = value;
  }
  const groups = optionalGroups(envelope.workspaceId, envelope.billingAccountId);
  return {
    distinctId: envelope.distinctId,
    name,
    properties: cleanProperties,
    ...(groups === undefined ? {} : { groups }),
    ...(envelope.eventId === undefined ? {} : { eventId: envelope.eventId }),
    ...(envelope.sessionId === undefined ? {} : { sessionId: envelope.sessionId }),
    ...(envelope.traceId === undefined ? {} : { traceId: envelope.traceId }),
    ...(envelope.commandId === undefined ? {} : { commandId: envelope.commandId }),
    ...(envelope.surface === undefined ? {} : { surface: envelope.surface }),
  };
};

/**
 * Normalizes a free token (like an error code or command action) to a safe
 * `ProductAnalyticsToken`, collapsing anything outside the allowed charset
 * to `"other"` so a schema rejection never drops a valid operational signal.
 */
const tokenPattern = /^[A-Za-z0-9_.:/-]{1,120}$/u;

export const safeToken = (value: string | null | undefined, fallback = "other"): string => {
  if (value === undefined || value === null) return fallback;
  const trimmed = value.trim();
  return tokenPattern.test(trimmed) ? trimmed : fallback;
};

/**
 * Builds a non-PII `$groupidentify` payload for a workspace group.
 * Never accepts workspace names, slugs, domains, or emails.
 */
export const workspaceGroupIdentify = (input: {
  readonly workspaceId: string;
  readonly billingAccountId?: string | undefined;
  readonly plan?: string | undefined;
  readonly billingStanding?: string | undefined;
  readonly activeSocialAccounts?: number | undefined;
  readonly seatCount?: number | undefined;
  readonly eventId?: string | undefined;
}): GroupIdentifyEvent => {
  const properties: Record<string, string | number | boolean> = {};
  if (input.billingAccountId !== undefined)
    properties["billing_account_id"] = input.billingAccountId;
  if (input.plan !== undefined) properties["plan"] = safeToken(input.plan);
  if (input.billingStanding !== undefined) {
    properties["billing_standing"] = safeToken(input.billingStanding);
  }
  if (input.activeSocialAccounts !== undefined) {
    properties["active_social_accounts"] = input.activeSocialAccounts;
  }
  if (input.seatCount !== undefined) properties["seat_count"] = input.seatCount;
  return {
    groupType: "workspace",
    groupKey: input.workspaceId,
    properties,
    ...(input.eventId === undefined ? {} : { eventId: input.eventId }),
  };
};

/**
 * Builds a non-PII `$groupidentify` payload for a billing account group,
 * linking Peal's `billing_account` group to Stripe's opaque customer and
 * subscription IDs for HogQL joins with the Stripe warehouse tables.
 */
export const billingAccountGroupIdentify = (input: {
  readonly billingAccountId: string;
  readonly stripeCustomerId?: string | undefined;
  readonly stripeSubscriptionId?: string | undefined;
  readonly plan?: string | undefined;
  readonly subscriptionStatus?: string | undefined;
  readonly paid?: boolean | undefined;
  readonly eventId?: string | undefined;
}): GroupIdentifyEvent => {
  const properties: Record<string, string | number | boolean> = {};
  if (input.stripeCustomerId !== undefined) {
    properties["stripe_customer_id"] = safeToken(input.stripeCustomerId);
  }
  if (input.stripeSubscriptionId !== undefined) {
    properties["stripe_subscription_id"] = safeToken(input.stripeSubscriptionId);
  }
  if (input.plan !== undefined) properties["plan"] = safeToken(input.plan);
  if (input.subscriptionStatus !== undefined) {
    properties["subscription_status"] = safeToken(input.subscriptionStatus);
  }
  if (input.paid !== undefined) properties["paid"] = input.paid;
  return {
    groupType: "billing_account",
    groupKey: input.billingAccountId,
    properties,
    ...(input.eventId === undefined ? {} : { eventId: input.eventId }),
  };
};

/** Service-actor helper for workspace-scoped background/policy/webhook events. */
export const workspaceEnvelope = (input: {
  readonly workspaceId: string;
  readonly billingAccountId?: string | undefined;
  readonly eventId?: string | undefined;
  readonly commandId?: string | undefined;
  readonly surface?: ProductSurface | undefined;
  readonly distinctId?: string | undefined;
  readonly sessionId?: PostHogSessionId | undefined;
  readonly traceId?: TraceId | undefined;
}): EventEnvelope => ({
  distinctId: input.distinctId ?? workspaceSubject(input.workspaceId),
  workspaceId: input.workspaceId,
  billingAccountId: input.billingAccountId ?? input.workspaceId,
  eventId: input.eventId,
  commandId: input.commandId,
  surface: input.surface,
  sessionId: input.sessionId,
  traceId: input.traceId,
});
