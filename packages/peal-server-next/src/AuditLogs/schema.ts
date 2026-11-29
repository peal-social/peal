import { index, jsonb, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

// The audit logs index keeps its table in a Postgres schema of its own. Its
// rows are what the EntryLedger projection wrote from the model's events;
// a day's book removed by retention takes its rows (`day`).
export const auditLogsSchema = pgSchema("audit_logs");

/** One audit log: one command a member sent, and how it ended. */
export const logs = auditLogsSchema.table(
  "logs",
  {
    // `${stream}:${seq}` of the event it came from: a replay writes the same row.
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    // The book it is on, `${workspaceId}.${YYYY-MM-DD}`.
    day: text("day").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "date" }).notNull(),
    action: text("action").notNull(),
    // `success` or `failure`, and the rejection's tag on a failure.
    result: text("result").notNull(),
    reason: text("reason"),
    surface: text("surface").notNull(),
    // Who did it: `user` or `apiKey`, and its id.
    actorType: text("actor_type").notNull(),
    actorId: text("actor_id").notNull(),
    // What it acted on: `[{ type, id }]`.
    targets: jsonb("targets").notNull(),
    requestId: text("request_id"),
  },
  (table) => [
    // A workspace's audit logs, newest first, paged by (occurred_at, id).
    index("logs_workspace_newest").on(table.workspaceId, table.occurredAt.desc(), table.id.desc()),
    // The `action` and `actor` filters.
    index("logs_workspace_action").on(table.workspaceId, table.action),
    index("logs_workspace_actor").on(table.workspaceId, table.actorId),
    // Removing a day's book.
    index("logs_day").on(table.day),
  ],
);
