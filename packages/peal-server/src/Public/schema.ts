import { index, integer, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The public API's own store, in a Postgres schema of its own: the
// requests each caller sent in each minute, which its rate limit counts,
// and the limits staff set for one workspace.
export const apiSchema = pgSchema("api");

/**
 * One caller's requests in one minute: `subject` names a key (`key:<id>`),
 * an application (`app:<client id>`) or a person in their own session
 * (`person:<user id>`), never a secret. Minutes past are deleted as new
 * ones start.
 */
export const rateWindows = apiSchema.table(
  "rate_windows",
  {
    subject: text("subject").notNull(),
    window: timestamp("window", { withTimezone: true, mode: "date" }).notNull(),
    count: integer("count").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subject, table.window] }),
    index("rate_windows_window").on(table.window),
  ],
);

/** A workspace's own rate limit, as staff set it, with their reason. */
export const workspaceLimits = apiSchema.table("workspace_limits", {
  workspaceId: text("workspace_id").primaryKey(),
  perMinute: integer("per_minute").notNull(),
  reason: text("reason").notNull(),
  setBy: text("set_by").notNull(),
  setAt: timestamp("set_at", { withTimezone: true, mode: "date" }).notNull(),
});

/**
 * Request payload fingerprints recorded per workspace, method, path and
 * `Idempotency-Key` for mutating public API requests. Kept for 30 days
 * (matching `@alchemy.run/domain`'s receipt retention) so reusing a key with
 * a different request payload is refused (`409 IdempotencyKeyReused`) across
 * aggregates, decisions, and store-backed mutations, while identical retries
 * proceed idempotently.
 */
export const idempotencyKeys = apiSchema.table(
  "idempotency_keys",
  {
    scopeKey: text("scope_key").primaryKey(),
    requestHash: text("request_hash").notNull(),
    status: text("status").notNull(),
    claimToken: text("claim_token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("idempotency_keys_expires_at").on(table.expiresAt)],
);
