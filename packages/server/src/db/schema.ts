import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Operational PostgreSQL 18 Drizzle schema for Peal.
 *
 * - Domain aggregates, views, policies, and sagas persist in `alchemy_domain_objects`
 *   (and Effect Cluster mailbox tables) via `PostgresClusterRuntime`.
 * - Better Auth core + Enterprise plugins (`jwt`, `twoFactor`, `oauthProvider`, `sso`, `scim`)
 *   manage their auth tables via Better Auth's native Postgres migration runner (`getMigrations`).
 * - These relational tables store workspace RBAC memberships, hashed API keys, AES-256-GCM
 *   encrypted social/ads OAuth credentials, scheduled background jobs, 23h publish fingerprints,
 *   enterprise SAML/SCIM/OAuth App metadata, developer API/webhook logs, and immutable audit trails.
 */

export const pealWorkspaceMemberships = pgTable(
  "peal_workspace_memberships",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    email: text("email").notNull(),
    mfaEnabled: boolean("mfa_enabled").default(false).notNull(),
    name: text("name").notNull(),
    role: text("role").notNull(), // "owner" | "editor" | "approver"
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.userId] })],
);

export const pealApiKeys = pgTable("peal_api_keys", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  id: text("id").primaryKey(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  revoked: boolean("revoked").default(false).notNull(),
  role: text("role").notNull(),
  scopesJson: text("scopes_json").notNull(),
  secretHash: text("secret_hash").notNull().unique(),
  userId: text("user_id").notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** AES-256-GCM envelope-encrypted social and ads OAuth credentials. */
export const pealOAuthTokens = pgTable("peal_oauth_tokens", {
  accessTokenCiphertext: text("access_token_ciphertext").notNull(),
  accountKind: text("account_kind").notNull(), // "social" | "ad"
  accountRefId: text("account_ref_id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  currency: text("currency"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  externalAccountId: text("external_account_id").notNull(),
  handle: text("handle").notNull(),
  keepOnDowngrade: boolean("keep_on_downgrade").default(false).notNull(),
  loginCustomerId: text("login_customer_id"),
  oauthClientId: text("oauth_client_id"),
  paused: boolean("paused").default(false).notNull(), // over the plan limit: connected, not publishing
  platform: text("platform").notNull(),
  providerUserId: text("provider_user_id"),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  scopes: text("scopes").notNull(),
  serviceUrl: text("service_url"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").notNull(),
  xAnalyticsOptIn: boolean("x_analytics_opt_in").default(false).notNull(),
});

/** Durable background job queue (scheduled posts, 5-min TikTok/YouTube checks, webhook retries, GDPR erasure). */
export const pealScheduledJobs = pgTable("peal_scheduled_jobs", {
  attempts: integer("attempts").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  fingerprint: text("fingerprint"), // The request that stored the job, when a repeated one must change nothing
  id: text("id").primaryKey(),
  kind: text("kind").notNull(), // "publishPost" | "liveVerification" | "webhookDelivery" | "erasure" | "userCleanup" | "mediaDeletion" | "withdrawalEmailRetry"
  lastError: text("last_error"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  maxAttempts: integer("max_attempts").default(3).notNull(),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }), // Asked for while the job was running
  payloadJson: text("payload_json").notNull(),
  runAt: timestamp("run_at", { withTimezone: true }).notNull(),
  status: text("status").default("pending").notNull(), // "pending" | "running" | "completed" | "failed"
  targetRef: text("target_ref").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** 23-hour idempotency fingerprint table preventing accidental duplicate publishes across retries/restarts. */
export const pealPublishFingerprints = pgTable("peal_publish_fingerprints", {
  confirmed: boolean("confirmed").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  fingerprint: text("fingerprint").primaryKey(),
  postId: text("post_id").notNull(),
  targetId: text("target_id").notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** Outbound Standard Webhooks delivery attempts & status history. */
export const pealWebhookDeliveries = pgTable("peal_webhook_deliveries", {
  attempt: integer("attempt").default(1).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  endpointId: text("endpoint_id").notNull(),
  eventId: text("event_id").notNull(),
  eventType: text("event_type").notNull(),
  id: text("id").primaryKey(),
  lastError: text("last_error"),
  latencyMs: integer("latency_ms").default(0).notNull(),
  requestSummary: text("request_summary").default("{}").notNull(),
  responseSummary: text("response_summary").default("{}").notNull(),
  statusCode: integer("status_code"),
  workspaceId: text("workspace_id").notNull(),
});

/** Real API & Webhook developer activity logs backing `/:workspace/settings/logs`. */
export const pealDeveloperLogs = pgTable("peal_developer_logs", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  endpoint: text("endpoint").notNull(),
  id: text("id").primaryKey(),
  kind: text("kind").notNull(), // "api" | "webhook"
  latencyMs: integer("latency_ms").default(0).notNull(),
  method: text("method").notNull(),
  requestSummary: text("request_summary").notNull(),
  responseSummary: text("response_summary").notNull(),
  statusCode: integer("status_code").notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** Immutable security, approval, auth, and billing audit trail backing `/:workspace/settings/security`. */
export const pealAuditEvents = pgTable("peal_audit_events", {
  action: text("action").notNull(),
  actorId: text("actor_id").notNull(),
  actorKind: text("actor_kind").default("human").notNull(), // "human" | "agent" | "system"
  actorLabel: text("actor_label").default("").notNull(),
  category: text("category").default("workspace").notNull(), // "ads" | "auth" | "keys" | "connections" | "workspace"
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  id: text("id").primaryKey(),
  ipAddress: text("ip_address").default("internal").notNull(),
  metadataJson: text("metadata_json").notNull(),
  targetId: text("target_id").notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** Enterprise SAML 2.0 SSO configuration per workspace (synced with Better Auth `@better-auth/sso`). */
export const pealEnterpriseSaml = pgTable("peal_enterprise_saml", {
  acsUrl: text("acs_url").notNull(),
  certificate: text("certificate").default("").notNull(),
  domain: text("domain").notNull(),
  domainVerified: boolean("domain_verified").default(false).notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  entityId: text("entity_id").notNull(),
  entryPoint: text("entry_point").default("").notNull(),
  issuer: text("issuer").default("").notNull(),
  metadataUrl: text("metadata_url").default("").notNull(),
  providerId: text("provider_id").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  verificationToken: text("verification_token").default("").notNull(),
  workspaceId: text("workspace_id").primaryKey(),
});

/** Enterprise SCIM 2.0 directory sync configuration per workspace (synced with Better Auth `@better-auth/scim`). */
export const pealEnterpriseScim = pgTable("peal_enterprise_scim", {
  connectionId: text("connection_id").notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  endpointUrl: text("endpoint_url").notNull(),
  lastSyncedAt: text("last_synced_at").default("Never").notNull(),
  syncedMembersCount: integer("synced_members_count").default(0).notNull(),
  tokenHash: text("token_hash").notNull(),
  tokenPrefix: text("token_prefix").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").primaryKey(),
});

/** Registered OAuth 2.1 PKCE applications per workspace (backed by Better Auth `@better-auth/oauth-provider`). */
export const pealOAuthApps = pgTable("peal_oauth_apps", {
  clientId: text("client_id").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdByUserId: text("created_by_user_id").notNull(),
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  scopesJson: text("scopes_json").notNull(),
  status: text("status").default("active").notNull(), // "active" | "revoked"
  workspaceId: text("workspace_id").notNull(),
});

/** Active Standard Webhooks endpoints per workspace for real outbound delivery fan-out. */
export const pealWebhookEndpoints = pgTable("peal_webhook_endpoints", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  eventsJson: text("events_json").notNull(),
  id: text("id").primaryKey(),
  revoked: boolean("revoked").default(false).notNull(),
  secretCiphertext: text("secret_ciphertext").notNull(),
  url: text("url").notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** Durable capability tokens backing zero-login `/review/:token` and `/connect/:token` visitor flows. */
export const pealVisitorTokens = pgTable("peal_visitor_tokens", {
  claimedAt: timestamp("claimed_at", { withTimezone: true }), // single-use connect session in progress
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  kind: text("kind").notNull(), // "review" | "connect"
  metadataJson: text("metadata_json").default("{}").notNull(),
  resourceId: text("resource_id").notNull(),
  revoked: boolean("revoked").default(false).notNull(),
  tokenHash: text("token_hash").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
});

/** Domain stream version each synced operational record has followed, so an older state never replaces a newer one. */
export const pealDomainSyncMarks = pgTable("peal_domain_sync_marks", {
  markKey: text("mark_key").primaryKey(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  version: bigint("version", { mode: "number" }).notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** Daily counters of mail users can trigger, keyed by hashed user, workspace and recipient. */
export const pealMailAllowances = pgTable(
  "peal_mail_allowances",
  {
    allowanceKey: text("allowance_key").notNull(),
    dayStart: timestamp("day_start", { withTimezone: true }).notNull(),
    sent: integer("sent").notNull(),
  },
  (table) => [primaryKey({ columns: [table.allowanceKey, table.dayStart] })],
);

/** When each workspace last had a job of each kind claimed, so the one served least recently is next. */
export const pealJobTurns = pgTable(
  "peal_job_turns",
  {
    kind: text("kind").notNull(),
    servedAt: timestamp("served_at", { withTimezone: true }).notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.workspaceId] })],
);

/** Which server may write: the one that started last holds the current generation (`WriterFence`). */
export const pealWriter = pgTable(
  "peal_writer",
  {
    generation: bigint("generation", { mode: "number" }).notNull(),
    id: integer("id").primaryKey(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check("peal_writer_id_check", sql`${table.id} = 1`)],
);

/** GDPR Art. 21 server-side product analytics opt-outs keyed by user or workspace subject ID. */
export const pealAnalyticsOptOuts = pgTable("peal_analytics_opt_outs", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  subjectId: text("subject_id").primaryKey(),
});

/** Non-PII confirmation status log for verified Meta & Threads data deletion callbacks. */
export const pealMetaDeletionRequests = pgTable("peal_meta_deletion_requests", {
  accountsDisconnected: integer("accounts_disconnected").default(0).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  confirmationCode: text("confirmation_code").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  provider: text("provider").notNull(), // "facebook" | "threads"
  status: text("status").notNull(), // "revoking" | "pending_purge" | "completed"
});

/** The Stripe webhook events that were processed to their end, so a repeated one is skipped. */
export const pealStripeEvents = pgTable("peal_stripe_events", {
  eventId: text("event_id").primaryKey(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Encrypted per-workspace Bring-Your-Own X Developer App credentials. */
export const pealByoXApps = pgTable("peal_byo_x_apps", {
  clientId: text("client_id").notNull(),
  clientSecretCiphertext: text("client_secret_ciphertext").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").primaryKey(),
});

/** Short-lived OAuth 2.0 / PKCE authorization states for social & ad network connect callbacks. */
export const pealOAuthStates = pgTable("peal_oauth_states", {
  codeVerifier: text("code_verifier").notNull(),
  connectTokenHash: text("connect_token_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  initiatedByUserId: text("initiated_by_user_id"), // null when a connect link or session started it
  kind: text("kind").notNull(), // "social" | "ad"
  provider: text("provider").notNull(),
  redirectAfter: text("redirect_after").notNull(),
  state: text("state").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
});

/** Materialized workspace billing tier & BYO X status synced from `BillingAccount` for fast entitlement checks. */
export const pealWorkspaceBilling = pgTable("peal_workspace_billing", {
  billingEnabled: boolean("billing_enabled").default(false).notNull(),
  boughtAsBusiness: boolean("bought_as_business"),
  byoXAppConfigured: boolean("byo_x_app_configured").default(false).notNull(),
  lastStripeEventCreated: bigint("last_stripe_event_created", { mode: "number" }),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  tier: text("tier").default("free").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").primaryKey(),
});

/** Deduplication log preventing repeated expiring-token alert emails during the 72h warning window. */
export const pealTokenHealthAlerts = pgTable("peal_token_health_alerts", {
  accountRefId: text("account_ref_id").notNull(),
  alertKey: text("alert_key").primaryKey(),
  alertedAt: timestamp("alerted_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** Uploaded media asset metadata mapping `(workspace_id, media_asset_id)` -> S3/local storage key & public URL. */
export const pealMediaAssets = pgTable(
  "peal_media_assets",
  {
    byteSize: integer("byte_size").notNull(),
    contentType: text("content_type").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    fileName: text("file_name").notNull(),
    mediaAssetId: text("media_asset_id").notNull(),
    objectKey: text("object_key").notNull(),
    publicUrl: text("public_url").notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.mediaAssetId] })],
);

/** Multi-tenant customer profiles keyed by caller-supplied `external_id` per workspace. */
export const pealProfiles = pgTable(
  "peal_profiles",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    displayName: text("display_name").notNull(),
    externalId: text("external_id").notNull(),
    id: text("id").primaryKey(),
    metadataJson: text("metadata_json").default("{}").notNull(),
    timeZone: text("time_zone").default("UTC").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [uniqueIndex("peal_profiles_ws_ext_uidx").on(table.workspaceId, table.externalId)],
);

/** Short-lived API-minted white-label `/connect/:token` OAuth sessions. */
export const pealConnectSessions = pgTable("peal_connect_sessions", {
  candidatesJson: text("candidates_json").default("[]").notNull(),
  connectUrl: text("connect_url").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  credentialsMode: text("credentials_mode").default("managed_oauth").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  headless: boolean("headless").default(false).notNull(),
  id: text("id").primaryKey(),
  platform: text("platform").notNull(),
  profileId: text("profile_id").notNull(),
  redirectUrl: text("redirect_url").notNull(),
  scopesJson: text("scopes_json").default("[]").notNull(),
  selectedJson: text("selected_json").default("[]").notNull(),
  status: text("status").default("pending").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").notNull(),
});

/** 24-hour idempotency key store for safe mutation retries and conflict detection (`409`). */
export const pealIdempotencyKeys = pgTable(
  "peal_idempotency_keys",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    requestHash: text("request_hash").notNull(),
    responseJson: text("response_json").notNull(),
    state: text("state").default("completed").notNull(), // "in_flight" | "completed"
    statusCode: integer("status_code").notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.idempotencyKey, table.method, table.path] }),
  ],
);

/** Monotonic cursor-indexed organic & paid analytics snapshots (strictly scoped, never blended). */
export const pealAnalyticsSnapshots = pgTable(
  "peal_analytics_snapshots",
  {
    adAccountId: text("ad_account_id"),
    connectionId: text("connection_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    deltaSeq: integer("delta_seq").primaryKey(),
    entityKey: text("entity_key").notNull(),
    payloadJson: text("payload_json").notNull(),
    platformOrNetwork: text("platform_or_network").notNull(),
    profileId: text("profile_id"),
    scope: text("scope").notNull(), // "organic_post" | "organic_account" | "paid_ad"
    syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow().notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [
    uniqueIndex("uidx_peal_analytics_entity").on(table.workspaceId, table.scope, table.entityKey),
  ],
);

/** Backfill job state powering `202 backfillPending` cold-start analytics responses. */
export const pealBackfillJobs = pgTable(
  "peal_backfill_jobs",
  {
    accountRefId: text("account_ref_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    estimatedReadyInSeconds: integer("estimated_ready_in_seconds").default(45).notNull(),
    id: text("id").primaryKey(),
    scope: text("scope").notNull(), // "organic_post" | "organic_account" | "paid_ad"
    status: text("status").default("pending").notNull(), // "pending" | "running" | "ready" | "failed"
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [
    uniqueIndex("peal_backfill_jobs_ws_scope_acc_uidx").on(
      table.workspaceId,
      table.scope,
      table.accountRefId,
    ),
  ],
);

/** Dead-letter queue for non-retryable or retry-exhausted Standard Webhooks deliveries. */
export const pealWebhookDlq = pgTable("peal_webhook_dlq", {
  attempts: integer("attempts").default(1).notNull(),
  deliveryId: text("delivery_id").primaryKey(),
  endpointId: text("endpoint_id").notNull(),
  endpointUrl: text("endpoint_url").notNull(),
  eventId: text("event_id").notNull(),
  eventType: text("event_type").notNull(),
  lastError: text("last_error").notNull(),
  lastStatusCode: integer("last_status_code"),
  payloadJson: text("payload_json").notNull(),
  quarantinedAt: timestamp("quarantined_at", { withTimezone: true }).defaultNow().notNull(),
  replayedAt: timestamp("replayed_at", { withTimezone: true }),
  workspaceId: text("workspace_id").notNull(),
});

/** Durable multipart and single-PUT media upload sessions with atomic state transitions. */
export const pealUploadSessions = pgTable("peal_upload_sessions", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  mediaId: text("media_id").primaryKey(),
  objectKey: text("object_key").notNull(),
  partSizeBytes: bigint("part_size_bytes", { mode: "number" }),
  publicUrl: text("public_url").notNull(),
  status: text("status").default("open").notNull(), // "open" | "completing" | "completed" | "aborting" | "aborted"
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  uploadId: text("upload_id"),
  workspaceId: text("workspace_id").notNull(),
});

/** Durable owner-configured paid ad account spend ceilings and write-approval flags. */
export const pealAdAccountSafety = pgTable(
  "peal_ad_account_safety",
  {
    adAccountId: text("ad_account_id").notNull(),
    currency: text("currency").notNull(),
    dailyBudgetCapMinorUnits: bigint("daily_budget_cap_minor_units", { mode: "number" }).notNull(),
    enableWrites: boolean("enable_writes").default(false).notNull(),
    learningPhaseWarnDeltaPct: integer("learning_phase_warn_delta_pct").default(20).notNull(),
    max24hBudgetDeltaPct: integer("max_24h_budget_delta_pct").default(50).notNull(),
    maxCampaignsCreatedPer24h: integer("max_campaigns_created_per_24h").default(10).notNull(),
    monthlySpendCeilingMinorUnits: bigint("monthly_spend_ceiling_minor_units", {
      mode: "number",
    }).notNull(),
    status: text("status").default("connectedReadOnly").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    workspaceId: text("workspace_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.adAccountId] })],
);

/** Durable human-approved paid ad Change Sheets with strict terminal state enforcement. */
export const pealAdChangeSheets = pgTable("peal_ad_change_sheets", {
  adAccountId: text("ad_account_id").notNull(),
  approvedBy: text("approved_by"),
  budgetDeltaPct: integer("budget_delta_pct"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  currency: text("currency").notNull(),
  currentValue: text("current_value").notNull(),
  field: text("field").notNull(),
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  learningPhaseWarning: boolean("learning_phase_warning").default(false).notNull(),
  network: text("network").notNull(),
  proposedBy: text("proposed_by").notNull(),
  proposedByKind: text("proposed_by_kind").notNull(),
  proposedDailyBudgetMinorUnits: bigint("proposed_daily_budget_minor_units", { mode: "number" }),
  proposedValue: text("proposed_value").notNull(),
  rationale: text("rationale").notNull(),
  status: text("status").default("pendingApproval").notNull(),
  targetRef: text("target_ref").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  workspaceId: text("workspace_id").notNull(),
});

export const pealSchema = {
  pealAdAccountSafety,
  pealAdChangeSheets,
  pealAnalyticsOptOuts,
  pealAnalyticsSnapshots,
  pealApiKeys,
  pealAuditEvents,
  pealBackfillJobs,
  pealByoXApps,
  pealConnectSessions,
  pealDeveloperLogs,
  pealEnterpriseSaml,
  pealEnterpriseScim,
  pealIdempotencyKeys,
  pealMailAllowances,
  pealMediaAssets,
  pealMetaDeletionRequests,
  pealOAuthApps,
  pealOAuthStates,
  pealOAuthTokens,
  pealProfiles,
  pealPublishFingerprints,
  pealScheduledJobs,
  pealStripeEvents,
  pealTokenHealthAlerts,
  pealUploadSessions,
  pealVisitorTokens,
  pealWebhookDeliveries,
  pealWebhookDlq,
  pealWebhookEndpoints,
  pealWorkspaceBilling,
  pealWorkspaceMemberships,
  pealWriter,
};
