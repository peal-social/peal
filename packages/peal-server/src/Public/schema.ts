import { index, integer, jsonb, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import type { StoredAnswer } from "./Idempotency.ts";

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
 * One record per workspace, method, path and `Idempotency-Key` of a public
 * API request that changes something (`Idempotency.ts`): the request's
 * fingerprint (`request_hash`, a digest of its query and body), whether it
 * is `pending` (running, its lease renewed while it runs) or `completed`,
 * and, for a request that succeeded, its `answer`: status, content type,
 * body and a digest of who sent it, given back to the same request sent
 * again until `answer_expires_at`. A request that failed leaves no record.
 * The record is kept 30 days from the answer, so another payload under the
 * key stays refused that long, and its answer 24 hours: the hourly purge
 * removes the answer past `answer_expires_at` and deletes the record past
 * `expires_at`, and both go with the workspace (`workspace_id`) when it is
 * erased. No answer is kept for an endpoint whose answer holds a secret
 * Peal issues (`peal-contract/Replay`). Records written before answers were
 * kept have no `workspace_id` and no `answer`: the purge deletes them; a
 * `pending_shared` status from then reads as `pending`.
 */
export const idempotencyKeys = apiSchema.table(
  "idempotency_keys",
  {
    scopeKey: text("scope_key").primaryKey(),
    requestHash: text("request_hash").notNull(),
    status: text("status").notNull(),
    claimToken: text("claim_token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    workspaceId: text("workspace_id"),
    answer: jsonb("answer").$type<StoredAnswer>(),
    answerExpiresAt: timestamp("answer_expires_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("idempotency_keys_expires_at").on(table.expiresAt),
    index("idempotency_keys_workspace_id").on(table.workspaceId),
    index("idempotency_keys_answer_expires_at").on(table.answerExpiresAt),
  ],
);
