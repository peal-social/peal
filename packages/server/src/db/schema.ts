import { boolean, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Relational PostgreSQL schema for Better Auth, encrypted OAuth token vault,
 * Standard Webhook delivery tracking, and immutable audit logs.
 *
 * Domain aggregates & views run on `@alchemy.run/domain` (Effect Cluster entities in
 * production, `Domain.InMemory` in local dev/tests); these relational tables store
 * credentials, auth sessions, and operational delivery logs cleanly.
 */

export const pealUsers = pgTable("peal_users", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  id: text("id").primaryKey(),
  image: text("image"),
  name: text("name").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const pealSessions = pgTable("peal_sessions", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  id: text("id").primaryKey(),
  ipAddress: text("ip_address"),
  token: text("token").notNull().unique(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => pealUsers.id, { onDelete: "cascade" }),
});

export const pealAuthAccounts = pgTable("peal_auth_accounts", {
  accessToken: text("access_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  accountId: text("account_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  id: text("id").primaryKey(),
  idToken: text("id_token"),
  password: text("password"),
  providerId: text("provider_id").notNull(),
  refreshToken: text("refresh_token"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => pealUsers.id, { onDelete: "cascade" }),
});

export const pealVerifications = pgTable("peal_verifications", {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  value: text("value").notNull(),
});

/** AES-256-GCM envelope-encrypted social and ads OAuth credentials. */
export const pealOAuthTokens = pgTable("peal_oauth_tokens", {
  accessTokenCiphertext: text("access_token_ciphertext").notNull(),
  accountKind: text("account_kind").notNull(), // "social" | "ad"
  accountRefId: text("account_ref_id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  platform: text("platform").notNull(),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  scopes: text("scopes").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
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
  statusCode: integer("status_code"),
  workspaceId: text("workspace_id").notNull(),
});

/** Immutable security, approval, and billing audit log. */
export const pealAuditEvents = pgTable("peal_audit_events", {
  action: text("action").notNull(),
  actorId: text("actor_id").notNull(),
  actorKind: text("actor_kind").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  id: text("id").primaryKey(),
  metadataJson: text("metadata_json").notNull(),
  targetId: text("target_id").notNull(),
  workspaceId: text("workspace_id").notNull(),
});

export const pealSchema = {
  pealAuditEvents,
  pealAuthAccounts,
  pealOAuthTokens,
  pealSessions,
  pealUsers,
  pealVerifications,
  pealWebhookDeliveries,
};
