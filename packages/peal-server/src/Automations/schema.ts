import {
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

// The automations model's Postgres tables in schema `automations`.
// Contains rule configs, zero-PII run summaries, check logs, action logs,
// cooldowns, loop-prevention output markers, schedule tick cursors, and
// workspace contact tags/fields seam.
export const automationsSchema = pgSchema("automations");

export const rules = automationsSchema.table(
  "rules",
  {
    automationId: text("automation_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status").notNull(),
    version: integer("version").notNull(),
    eventType: text("event_type"),
    scheduleInterval: text("schedule_interval"),
    spec: jsonb("spec"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_rules_workspace_created").on(
      table.workspaceId,
      table.createdAt.desc(),
      table.automationId.desc(),
    ),
    index("automations_rules_workspace_event").on(
      table.workspaceId,
      table.status,
      table.kind,
      table.eventType,
    ),
    index("automations_rules_active_schedule").on(table.status, table.kind),
  ],
);

export const runs = automationsSchema.table(
  "runs",
  {
    runId: text("run_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    automationId: text("automation_id").notNull(),
    kind: text("kind").notNull(),
    triggerType: text("trigger_type").notNull(),
    eventId: text("event_id"),
    subjectId: text("subject_id"),
    status: text("status").notNull(),
    metered: boolean("metered").notNull(),
    steps: jsonb("steps").notNull(),
    errorCode: text("error_code"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("automations_runs_automation_newest").on(
      table.workspaceId,
      table.automationId,
      table.startedAt.desc(),
      table.runId.desc(),
    ),
  ],
);

export const checks = automationsSchema.table(
  "checks",
  {
    checkId: text("check_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    automationId: text("automation_id").notNull(),
    subjectId: text("subject_id"),
    matched: boolean("matched").notNull(),
    reason: text("reason"),
    checkedAt: timestamp("checked_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_checks_automation_newest").on(
      table.workspaceId,
      table.automationId,
      table.checkedAt.desc(),
      table.checkId.desc(),
    ),
  ],
);

export const actions = automationsSchema.table(
  "actions",
  {
    actionId: text("action_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    automationId: text("automation_id").notNull(),
    runId: text("run_id").notNull(),
    stepType: text("step_type").notNull(),
    subjectId: text("subject_id"),
    status: text("status").notNull(),
    errorCode: text("error_code"),
    executedAt: timestamp("executed_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_actions_workspace_newest").on(
      table.workspaceId,
      table.executedAt.desc(),
      table.actionId.desc(),
    ),
    index("automations_actions_automation_day").on(
      table.workspaceId,
      table.automationId,
      table.status,
      table.executedAt,
    ),
  ],
);

export const cooldowns = automationsSchema.table(
  "cooldowns",
  {
    automationId: text("automation_id").notNull(),
    subjectKey: text("subject_key").notNull(),
    workspaceId: text("workspace_id").notNull(),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.automationId, table.subjectKey] }),
    index("automations_cooldowns_workspace").on(table.workspaceId),
  ],
);

export const automatedOutputs = automationsSchema.table(
  "automated_outputs",
  {
    workspaceId: text("workspace_id").notNull(),
    outputId: text("output_id").notNull(),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.outputId] })],
);

export const scheduleTicks = automationsSchema.table(
  "schedule_ticks",
  {
    automationId: text("automation_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("automations_schedule_ticks_workspace").on(table.workspaceId)],
);

export const contacts = automationsSchema.table(
  "contacts",
  {
    workspaceId: text("workspace_id").notNull(),
    contactId: text("contact_id").notNull(),
    tags: jsonb("tags").notNull(),
    fields: jsonb("fields").notNull(),
    socialAccountId: text("social_account_id"),
    conversationId: text("conversation_id"),
    platform: text("platform"),
    lastInboundAt: text("last_inbound_at"),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.contactId] })],
);

export const sequences = automationsSchema.table(
  "sequences",
  {
    sequenceId: text("sequence_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status").notNull(),
    version: integer("version").notNull(),
    spec: jsonb("spec").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_sequences_workspace_newest").on(
      table.workspaceId,
      table.createdAt.desc(),
      table.sequenceId.desc(),
    ),
  ],
);

export const enrollments = automationsSchema.table(
  "enrollments",
  {
    enrollmentId: text("enrollment_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    sequenceId: text("sequence_id").notNull(),
    contactId: text("contact_id").notNull(),
    socialAccountId: text("social_account_id"),
    conversationId: text("conversation_id"),
    platform: text("platform"),
    status: text("status").notNull(),
    currentStepIndex: integer("current_step_index").notNull(),
    totalSteps: integer("total_steps").notNull(),
    nextDueAt: timestamp("next_due_at", { withTimezone: true, mode: "date" }),
    stopReason: text("stop_reason"),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_enrollments_sequence_newest").on(
      table.workspaceId,
      table.sequenceId,
      table.enrolledAt.desc(),
      table.enrollmentId.desc(),
    ),
    index("automations_enrollments_due").on(table.status, table.nextDueAt),
    index("automations_enrollments_contact_active").on(
      table.workspaceId,
      table.contactId,
      table.status,
    ),
  ],
);
