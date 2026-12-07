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
    index("logs_workspace_newest").on(
      table.workspaceId,
      table.occurredAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    // The `action` and `actor` filters, ordered newest first.
    index("logs_workspace_action").on(
      table.workspaceId,
      table.action,
      table.occurredAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index("logs_workspace_actor").on(
      table.workspaceId,
      table.actorId,
      table.occurredAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    // Removing a day's book.
    index("logs_day").on(table.day),
  ],
);

/**
 * One entry of the staff's audit log: one command a staff member sent, the
 * reason they gave and how it ended. Kept a year; a day's book removed by
 * retention takes its rows (`day`).
 */
export const staffEntries = auditLogsSchema.table(
  "staff_entries",
  {
    // `${stream}:${seq}` of the event it came from: a replay writes the same row.
    id: text("id").primaryKey(),
    // The book it is on, `YYYY-MM-DD`.
    day: text("day").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "date" }).notNull(),
    staffId: text("staff_id").notNull(),
    action: text("action").notNull(),
    reason: text("reason"),
    // `success` or `failure`, and the rejection's tag on a failure.
    result: text("result").notNull(),
    refusal: text("refusal"),
    surface: text("surface").notNull(),
    // What it acted on: `[{ type, id }]`.
    targets: jsonb("targets").notNull(),
    // Every target's id, for the filter by what was acted on.
    targetIds: text("target_ids").array().notNull(),
    requestId: text("request_id"),
  },
  (table) => [
    index("staff_entries_newest").on(
      table.occurredAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index("staff_entries_staff").on(
      table.staffId,
      table.occurredAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index("staff_entries_targets").using("gin", table.targetIds),
    index("staff_entries_day").on(table.day),
  ],
);
