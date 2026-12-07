import {
  boolean,
  doublePrecision,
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
      table.createdAt.desc().nullsFirst(),
      table.automationId.desc().nullsFirst(),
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
      table.startedAt.desc().nullsFirst(),
      table.runId.desc().nullsFirst(),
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
      table.checkedAt.desc().nullsFirst(),
      table.checkId.desc().nullsFirst(),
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
      table.executedAt.desc().nullsFirst(),
      table.actionId.desc().nullsFirst(),
    ),
    index("automations_actions_automation_newest").on(
      table.workspaceId,
      table.automationId,
      table.executedAt.desc().nullsFirst(),
      table.actionId.desc().nullsFirst(),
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
      table.createdAt.desc().nullsFirst(),
      table.sequenceId.desc().nullsFirst(),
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
    cycle: integer("cycle").notNull().default(1),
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
      table.enrolledAt.desc().nullsFirst(),
      table.enrollmentId.desc().nullsFirst(),
    ),
    index("automations_enrollments_due").on(table.status, table.nextDueAt),
    index("automations_enrollments_contact_active").on(
      table.workspaceId,
      table.contactId,
      table.status,
    ),
  ],
);

export const workflows = automationsSchema.table(
  "workflows",
  {
    workflowId: text("workflow_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    triggerType: text("trigger_type").notNull(),
    status: text("status").notNull(),
    version: integer("version").notNull(),
    spec: jsonb("spec").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_workflows_workspace_newest").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.workflowId.desc().nullsFirst(),
    ),
    index("automations_workflows_active_trigger").on(
      table.workspaceId,
      table.status,
      table.triggerType,
    ),
  ],
);

export const workflowExecutions = automationsSchema.table(
  "workflow_executions",
  {
    executionId: text("execution_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    workflowId: text("workflow_id").notNull(),
    workflowVersion: integer("workflow_version").notNull(),
    triggerType: text("trigger_type").notNull(),
    contactId: text("contact_id"),
    status: text("status").notNull(),
    testMode: boolean("test_mode").notNull(),
    currentNodeId: text("current_node_id"),
    waitingKind: text("waiting_kind"),
    waitingSaveAs: text("waiting_save_as"),
    resumeAt: timestamp("resume_at", { withTimezone: true, mode: "date" }),
    variables: jsonb("variables").notNull(),
    stepsExecuted: integer("steps_executed").notNull(),
    errorCode: text("error_code"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("automations_wf_exec_workflow_newest").on(
      table.workspaceId,
      table.workflowId,
      table.startedAt.desc().nullsFirst(),
      table.executionId.desc().nullsFirst(),
    ),
    index("automations_wf_exec_due").on(table.status, table.resumeAt),
    index("automations_wf_exec_waiting_reply").on(
      table.workspaceId,
      table.contactId,
      table.status,
      table.waitingKind,
    ),
  ],
);

export const workflowExecutionEvents = automationsSchema.table(
  "workflow_execution_events",
  {
    eventId: text("event_id").primaryKey(),
    executionId: text("execution_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    workflowId: text("workflow_id").notNull(),
    seq: integer("seq").notNull(),
    nodeId: text("node_id").notNull(),
    nodeType: text("node_type").notNull(),
    status: text("status").notNull(),
    branch: text("branch"),
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_wf_exec_events_seq").on(table.executionId, table.seq),
    index("automations_wf_exec_events_workspace").on(table.workspaceId),
  ],
);

export const workflowReferrals = automationsSchema.table(
  "workflow_referrals",
  {
    workflowId: text("workflow_id").notNull(),
    contactId: text("contact_id").notNull(),
    referralKey: text("referral_key").notNull(),
    workspaceId: text("workspace_id").notNull(),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workflowId, table.contactId, table.referralKey] }),
    index("automations_wf_referrals_workspace").on(table.workspaceId),
  ],
);

export const adRules = automationsSchema.table(
  "ad_rules",
  {
    ruleId: text("rule_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    adAccountId: text("ad_account_id").notNull(),
    level: text("level").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status").notNull(),
    version: integer("version").notNull(),
    spec: jsonb("spec").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_ad_rules_workspace_created").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.ruleId.desc().nullsFirst(),
    ),
    index("automations_ad_rules_active").on(table.status),
  ],
);

export const adRuleActivity = automationsSchema.table(
  "ad_rule_activity",
  {
    activityId: text("activity_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    ruleId: text("rule_id").notNull(),
    adAccountId: text("ad_account_id").notNull(),
    objectId: text("object_id").notNull(),
    level: text("level").notNull(),
    action: text("action").notNull(),
    status: text("status").notNull(),
    previousState: jsonb("previous_state"),
    appliedState: jsonb("applied_state"),
    budgetRaiseAmount: integer("budget_raise_amount").notNull(),
    budgetRaisePercent: doublePrecision("budget_raise_percent").notNull(),
    reason: text("reason"),
    executedAt: timestamp("executed_at", { withTimezone: true, mode: "date" }).notNull(),
    undoneAt: timestamp("undone_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("automations_ad_rule_activity_workspace_newest").on(
      table.workspaceId,
      table.executedAt.desc().nullsFirst(),
      table.activityId.desc().nullsFirst(),
    ),
    index("automations_ad_rule_activity_rule_newest").on(
      table.workspaceId,
      table.ruleId,
      table.executedAt.desc().nullsFirst(),
      table.activityId.desc().nullsFirst(),
    ),
    index("automations_ad_rule_activity_account_newest").on(
      table.workspaceId,
      table.adAccountId,
      table.executedAt.desc().nullsFirst(),
      table.activityId.desc().nullsFirst(),
    ),
    index("automations_ad_rule_activity_daily_raises").on(
      table.workspaceId,
      table.adAccountId,
      table.status,
      table.executedAt,
    ),
  ],
);

export const approvals = automationsSchema.table(
  "approvals",
  {
    approvalId: text("approval_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    automationId: text("automation_id").notNull(),
    runId: text("run_id").notNull(),
    stepIndex: integer("step_index").notNull(),
    actionType: text("action_type").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    status: text("status").notNull(),
    decidedBy: text("decided_by"),
    decisionReason: text("decision_reason"),
    remainingSteps: jsonb("remaining_steps").notNull(),
    facts: jsonb("facts").notNull(),
    subjectId: text("subject_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_approvals_workspace_newest").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.approvalId.desc().nullsFirst(),
    ),
    index("automations_approvals_automation_newest").on(
      table.workspaceId,
      table.automationId,
      table.createdAt.desc().nullsFirst(),
      table.approvalId.desc().nullsFirst(),
    ),
    index("automations_approvals_pending_expiry").on(table.status, table.expiresAt),
  ],
);

export const templates = automationsSchema.table(
  "templates",
  {
    templateId: text("template_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category").notNull(),
    kind: text("kind").notNull(),
    spec: jsonb("spec").notNull(),
    tags: jsonb("tags").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("automations_templates_workspace_newest").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.templateId.desc().nullsFirst(),
    ),
  ],
);
