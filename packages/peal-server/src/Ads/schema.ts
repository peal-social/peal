import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import type { StagedChange } from "peal-contract/AdsSchemasB2";

// The ads model's stores, in a Postgres schema of their own: the indexes
// its projections write and its lists read, what the sweep read from the
// networks, and the listings' pace. Never a token (the social accounts'
// vault keeps them), never a targeting, a beneficiary or a payer.
export const adsSchema = pgSchema("ads");

/** Each ad account a workspace connected (`AccountLedger`). */
export const accounts = adsSchema.table(
  "accounts",
  {
    adAccountId: text("ad_account_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    networkAccountId: text("network_account_id").notNull(),
    connectionId: text("connection_id").notNull(),
    name: text("name").notNull(),
    currency: text("currency").notNull(),
    timeZone: text("time_zone").notNull(),
    status: text("status").notNull(),
    connected: boolean("connected").notNull(),
  },
  (table) => [
    index("accounts_workspace").on(table.workspaceId, table.adAccountId),
    index("accounts_network_account").on(table.networkAccountId),
    index("accounts_connection").on(table.connectionId),
  ],
);

/** Each boost, where it stands and what it still commits (`BoostLedger`). */
export const boosts = adsSchema.table(
  "boosts",
  {
    boostId: text("boost_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    adAccountId: text("ad_account_id").notNull(),
    postId: text("post_id").notNull(),
    status: text("status").notNull(),
    committed: integer("committed").notNull(),
    currency: text("currency").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }).notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("boosts_workspace_newest").on(
      table.workspaceId,
      table.requestedAt.desc().nullsFirst(),
      table.boostId.desc().nullsFirst(),
    ),
    index("boosts_workspace_post_newest").on(
      table.workspaceId,
      table.postId,
      table.requestedAt.desc().nullsFirst(),
      table.boostId.desc().nullsFirst(),
    ),
    index("boosts_workspace_account_newest").on(
      table.workspaceId,
      table.adAccountId,
      table.requestedAt.desc().nullsFirst(),
      table.boostId.desc().nullsFirst(),
    ),
  ],
);

/** When each account is next read by the sweep: where a sweep stopped. */
export const sweeps = adsSchema.table(
  "sweeps",
  {
    adAccountId: text("ad_account_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    nextAt: timestamp("next_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("sweeps_due").on(table.nextAt)],
);

/**
 * What the network said of each account's own money on its last read: the
 * spend cap set there and what it spent against it, in minor units (null
 * when the network says none), and when that was.
 */
export const facts = adsSchema.table("facts", {
  adAccountId: text("ad_account_id").primaryKey(),
  spendCap: bigint("spend_cap", { mode: "number" }),
  amountSpent: bigint("amount_spent", { mode: "number" }),
  readAt: timestamp("read_at", { withTimezone: true, mode: "date" }).notNull(),
});

/** Each campaign of an account, as last read. */
export const campaigns = adsSchema.table(
  "campaigns",
  {
    adAccountId: text("ad_account_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull(),
  },
  (table) => [primaryKey({ columns: [table.adAccountId, table.campaignId] })],
);

/** One day's numbers of one ad or campaign, kept `retentionDays` days. */
export const insightDays = adsSchema.table(
  "insight_days",
  {
    adAccountId: text("ad_account_id").notNull(),
    objectId: text("object_id").notNull(),
    day: text("day").notNull(),
    spend: integer("spend").notNull(),
    impressions: integer("impressions").notNull(),
    reach: integer("reach"),
    clicks: integer("clicks").notNull(),
    results: integer("results"),
  },
  (table) => [
    primaryKey({ columns: [table.adAccountId, table.objectId, table.day] }),
    index("insight_days_day").on(table.day),
  ],
);

/** Each listing a member took of what a connection reaches, kept a day. */
export const listings = adsSchema.table(
  "listings",
  {
    id: serial("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    connectionId: text("connection_id").notNull(),
    network: text("network").notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("listings_taken").on(table.takenAt),
    index("listings_connection_taken").on(table.connectionId, table.takenAt),
    index("listings_workspace_taken").on(table.workspaceId, table.takenAt),
    index("listings_network_taken").on(table.network, table.takenAt),
  ],
);

/** Ads alerts dismissed by a workspace member. */
export const alertDismissals = adsSchema.table(
  "alert_dismissals",
  {
    workspaceId: text("workspace_id").notNull(),
    alertId: text("alert_id").notNull(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.alertId] })],
);

/** Proposed ad changes staged for human-in-the-loop review before execution. */
export const stagedChanges = adsSchema.table(
  "staged_changes",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    adAccountId: text("ad_account_id").notNull(),
    kind: text("kind").notNull(),
    targetId: text("target_id"),
    summary: text("summary").notNull(),
    payload: jsonb("payload").$type<StagedChange["payload"]>().notNull(),
    estimatedSpend: integer("estimated_spend"),
    currency: text("currency"),
    status: text("status").notNull(),
    resultObjectId: text("result_object_id"),
    failureCode: text("failure_code"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("staged_changes_workspace").on(table.workspaceId, table.createdAt.desc().nullsFirst()),
  ],
);

/** Workspace-local CRM status and notes for ad leads (never stores lead PII). */
export const leadMetadata = adsSchema.table(
  "lead_metadata",
  {
    workspaceId: text("workspace_id").notNull(),
    leadId: text("lead_id").notNull(),
    adAccountId: text("ad_account_id").notNull(),
    formId: text("form_id"),
    status: text("status").notNull(),
    notes: text("notes"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.leadId] })],
);

/** Tracking tag ids assigned to an ad for conversion attribution. */
export const adTrackingTags = adsSchema.table(
  "ad_tracking_tags",
  {
    workspaceId: text("workspace_id").notNull(),
    adAccountId: text("ad_account_id").notNull(),
    adId: text("ad_id").notNull(),
    tagIds: jsonb("tag_ids").$type<Array<string>>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.adAccountId, table.adId] })],
);

/** Deduplication keys for server-side Conversions API events (event IDs only, never PII). */
export const conversionDedup = adsSchema.table(
  "conversion_dedup",
  {
    workspaceId: text("workspace_id").notNull(),
    adAccountId: text("ad_account_id").notNull(),
    tagId: text("tag_id").notNull(),
    eventId: text("event_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.adAccountId, table.tagId, table.eventId] }),
    index("conversion_dedup_recorded").on(table.recordedAt),
  ],
);
