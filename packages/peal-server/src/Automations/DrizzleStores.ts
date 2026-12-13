import { and, asc, count, desc, eq, gte, isNotNull, lte, lt, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  AdRuleActivityRow,
  AdRuleRow,
  AdRuleStore,
} from "peal-domain-automations/AdRule/AdRuleStore";
import { ApprovalRow, ApprovalStore } from "peal-domain-automations/Approval/ApprovalStore";
import { AutomationIndex, AutomationRow } from "peal-domain-automations/Automation/AutomationIndex";
import { type ContactRecord, Contacts } from "peal-domain-automations/Ports/Contacts";
import {
  ActionRow,
  CheckRow,
  isTerminalRunStatus,
  RunRow,
  RunStore,
} from "peal-domain-automations/Run/RunStore";
import {
  enrollmentCycleOf,
  EnrollmentRow,
  SequenceRow,
  SequenceStore,
} from "peal-domain-automations/Sequence/SequenceStore";
import {
  builtInTemplates,
  TemplateRow,
  TemplateStore,
} from "peal-domain-automations/Template/TemplateStore";
import {
  WorkflowExecutionEventRow,
  WorkflowExecutionRow,
  WorkflowRow,
  WorkflowStore,
} from "peal-domain-automations/Workflow/WorkflowStore";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import {
  actions,
  adRuleActivity,
  adRules,
  approvals,
  automatedOutputs,
  checks,
  contacts,
  cooldowns,
  enrollments,
  rules,
  runs,
  scheduleTicks,
  sequences,
  templates,
  workflowExecutionEvents,
  workflowExecutions,
  workflowReferrals,
  workflows,
} from "./schema.ts";

type Url<E, R> = Effect.Effect<Redacted.Redacted<string>, E, R>;

const decodeAutomationRow = Schema.decodeUnknownEffect(AutomationRow);
const decodeRunRow = Schema.decodeUnknownEffect(RunRow);
const decodeCheckRow = Schema.decodeUnknownEffect(CheckRow);
const decodeActionRow = Schema.decodeUnknownEffect(ActionRow);
const toDate = (at: DateTime.Utc) => DateTime.toDateUtc(at);

const toAutomationRow = (row: typeof rules.$inferSelect) =>
  decodeAutomationRow({
    automationId: row.automationId,
    workspaceId: row.workspaceId,
    kind: row.kind,
    name: row.name,
    description: row.description,
    status: row.status,
    version: row.version,
    eventType: row.eventType,
    scheduleInterval: row.scheduleInterval,
    spec: row.spec,
    createdAt: DateTime.makeUnsafe(row.createdAt),
    updatedAt: DateTime.makeUnsafe(row.updatedAt),
  }).pipe(Effect.orDie);

const toRunRow = (row: typeof runs.$inferSelect) =>
  decodeRunRow({
    runId: row.runId,
    workspaceId: row.workspaceId,
    automationId: row.automationId,
    kind: row.kind,
    triggerType: row.triggerType,
    eventId: row.eventId,
    subjectId: row.subjectId,
    status: row.status,
    metered: row.metered,
    steps: row.steps,
    errorCode: row.errorCode,
    startedAt: DateTime.makeUnsafe(row.startedAt),
    finishedAt: row.finishedAt === null ? null : DateTime.makeUnsafe(row.finishedAt),
  }).pipe(Effect.orDie);

const toCheckRow = (row: typeof checks.$inferSelect) =>
  decodeCheckRow({
    checkId: row.checkId,
    workspaceId: row.workspaceId,
    automationId: row.automationId,
    subjectId: row.subjectId,
    matched: row.matched,
    reason: row.reason,
    checkedAt: DateTime.makeUnsafe(row.checkedAt),
  }).pipe(Effect.orDie);

const toActionRow = (row: typeof actions.$inferSelect) =>
  decodeActionRow({
    actionId: row.actionId,
    workspaceId: row.workspaceId,
    automationId: row.automationId,
    runId: row.runId,
    stepType: row.stepType,
    subjectId: row.subjectId,
    status: row.status,
    errorCode: row.errorCode,
    executedAt: DateTime.makeUnsafe(row.executedAt),
  }).pipe(Effect.orDie);

/** Postgres implementation of `AutomationIndex` (`automations.rules`). */
export const DrizzleAutomationIndex = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    AutomationIndex,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return AutomationIndex.of({
        put: (row) =>
          run(
            db
              .insert(rules)
              .values({
                automationId: row.automationId,
                workspaceId: row.workspaceId,
                kind: row.kind,
                name: row.name,
                description: row.description,
                status: row.status,
                version: row.version,
                eventType: row.eventType,
                scheduleInterval: row.scheduleInterval,
                spec: row.spec,
                createdAt: toDate(row.createdAt),
                updatedAt: toDate(row.updatedAt),
              })
              .onConflictDoUpdate({
                target: rules.automationId,
                set: {
                  kind: row.kind,
                  name: row.name,
                  description: row.description,
                  status: row.status,
                  version: row.version,
                  eventType: row.eventType,
                  scheduleInterval: row.scheduleInterval,
                  spec: row.spec,
                  updatedAt: toDate(row.updatedAt),
                },
              }),
          ).pipe(Effect.asVoid),
        remove: (automationId) =>
          run(db.delete(rules).where(eq(rules.automationId, automationId))).pipe(Effect.asVoid),
        get: (automationId) =>
          Effect.gen(function* () {
            const found = yield* run(
              db.select().from(rules).where(eq(rules.automationId, automationId)).limit(1),
            );
            const first = found[0];
            return first === undefined ? null : yield* toAutomationRow(first);
          }),
        page: ({ workspaceId, kind, status, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(rules.workspaceId, workspaceId),
              ...Option.match(kind, { onNone: () => [], onSome: (k) => [eq(rules.kind, k)] }),
              ...Option.match(status, { onNone: () => [], onSome: (s) => [eq(rules.status, s)] }),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ createdAt: rules.createdAt, automationId: rules.automationId })
                  .from(rules)
                  .where(
                    and(eq(rules.workspaceId, workspaceId), eq(rules.automationId, after.value)),
                  )
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${rules.createdAt}, ${rules.automationId}) < (${cursor.createdAt}, ${cursor.automationId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(rules)
                .where(and(...filters))
                .orderBy(desc(rules.createdAt), desc(rules.automationId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toAutomationRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.automationId ?? null) : null,
            };
          }),
        listActiveByEvent: (workspaceId, eventType) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(rules)
                .where(
                  and(
                    eq(rules.workspaceId, workspaceId),
                    eq(rules.status, "active"),
                    eq(rules.kind, "event"),
                    eq(rules.eventType, eventType),
                  ),
                )
                .orderBy(desc(rules.createdAt), desc(rules.automationId)),
            ),
            (rows) => Effect.forEach(rows, toAutomationRow, { concurrency: 1 }),
          ),
        // Drawn anew each time it runs: the query is built when it runs.
        listActiveScheduled: Effect.suspend(() =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(rules)
                .where(and(eq(rules.status, "active"), eq(rules.kind, "schedule")))
                .orderBy(desc(rules.createdAt), desc(rules.automationId)),
            ),
            (rows) => Effect.forEach(rows, toAutomationRow, { concurrency: 1 }),
          ),
        ),
        ofWorkspace: (workspaceId) =>
          Effect.flatMap(
            run(db.select().from(rules).where(eq(rules.workspaceId, workspaceId))),
            (rows) => Effect.forEach(rows, toAutomationRow, { concurrency: 1 }),
          ),
        removeWorkspace: (workspaceId) =>
          run(db.delete(rules).where(eq(rules.workspaceId, workspaceId))).pipe(Effect.asVoid),
      });
    }),
  );

/** Postgres implementation of `RunStore` (`automations.runs`, `checks`, `actions`, `cooldowns`, `automated_outputs`, `schedule_ticks`). */
export const DrizzleRunStore = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    RunStore,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return RunStore.of({
        insertRunIfAbsent: (row) =>
          run(
            db
              .insert(runs)
              .values({
                runId: row.runId,
                workspaceId: row.workspaceId,
                automationId: row.automationId,
                kind: row.kind,
                triggerType: row.triggerType,
                eventId: row.eventId,
                subjectId: row.subjectId,
                status: row.status,
                metered: row.metered,
                steps: row.steps,
                errorCode: row.errorCode,
                startedAt: toDate(row.startedAt),
                finishedAt: row.finishedAt === null ? null : toDate(row.finishedAt),
              })
              .onConflictDoNothing({ target: runs.runId }),
          ).pipe(Effect.asVoid),
        putRun: (row) => {
          const incomingTerminal = isTerminalRunStatus(row.status);
          return run(
            db
              .insert(runs)
              .values({
                runId: row.runId,
                workspaceId: row.workspaceId,
                automationId: row.automationId,
                kind: row.kind,
                triggerType: row.triggerType,
                eventId: row.eventId,
                subjectId: row.subjectId,
                status: row.status,
                metered: row.metered,
                steps: row.steps,
                errorCode: row.errorCode,
                startedAt: toDate(row.startedAt),
                finishedAt: row.finishedAt === null ? null : toDate(row.finishedAt),
              })
              .onConflictDoUpdate({
                target: runs.runId,
                set: {
                  status: row.status,
                  steps: row.steps,
                  errorCode: row.errorCode,
                  finishedAt: row.finishedAt === null ? null : toDate(row.finishedAt),
                },
                setWhere: incomingTerminal
                  ? sql`${runs.status} IN ('running', 'waiting_approval')`
                  : row.status === "waiting_approval"
                    ? sql`${runs.status} = 'running' OR (${runs.status} = 'waiting_approval' AND jsonb_array_length(${runs.steps}) <= ${row.steps.length})`
                    : sql`${runs.status} = 'running' AND jsonb_array_length(${runs.steps}) <= ${row.steps.length}`,
              }),
          ).pipe(Effect.asVoid);
        },
        claimRunForResume: ({ runId, approvalId }) =>
          Effect.gen(function* () {
            const updated = yield* run(
              db
                .update(runs)
                .set({ status: "running" })
                .where(
                  and(
                    eq(runs.runId, runId),
                    eq(runs.status, "waiting_approval"),
                    sql`(jsonb_array_length(${runs.steps}) = 0 OR COALESCE(${runs.steps} -> (jsonb_array_length(${runs.steps}) - 1) ->> 'status', '') <> 'waiting_approval' OR ${runs.steps} -> (jsonb_array_length(${runs.steps}) - 1) ->> 'actionId' IS NULL OR ${runs.steps} -> (jsonb_array_length(${runs.steps}) - 1) ->> 'actionId' = ${approvalId})`,
                  ),
                )
                .returning(),
            );
            const first = updated[0];
            return first === undefined ? null : yield* toRunRow(first);
          }),
        getRun: (runId) =>
          Effect.gen(function* () {
            const found = yield* run(db.select().from(runs).where(eq(runs.runId, runId)).limit(1));
            const first = found[0];
            return first === undefined ? null : yield* toRunRow(first);
          }),
        pageRuns: ({ workspaceId, automationId, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(runs.workspaceId, workspaceId),
              eq(runs.automationId, automationId),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ startedAt: runs.startedAt, runId: runs.runId })
                  .from(runs)
                  .where(
                    and(
                      eq(runs.workspaceId, workspaceId),
                      eq(runs.automationId, automationId),
                      eq(runs.runId, after.value),
                    ),
                  )
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${runs.startedAt}, ${runs.runId}) < (${cursor.startedAt}, ${cursor.runId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(runs)
                .where(and(...filters))
                .orderBy(desc(runs.startedAt), desc(runs.runId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toRunRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.runId ?? null) : null,
            };
          }),
        recordCheck: (row) =>
          run(
            db
              .insert(checks)
              .values({
                checkId: row.checkId,
                workspaceId: row.workspaceId,
                automationId: row.automationId,
                subjectId: row.subjectId,
                matched: row.matched,
                reason: row.reason,
                checkedAt: toDate(row.checkedAt),
              })
              .onConflictDoUpdate({
                target: checks.checkId,
                set: {
                  matched: row.matched,
                  reason: row.reason,
                  checkedAt: toDate(row.checkedAt),
                },
              }),
          ).pipe(Effect.asVoid),
        pageChecks: ({ workspaceId, automationId, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(checks.workspaceId, workspaceId),
              eq(checks.automationId, automationId),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ checkedAt: checks.checkedAt, checkId: checks.checkId })
                  .from(checks)
                  .where(
                    and(
                      eq(checks.workspaceId, workspaceId),
                      eq(checks.automationId, automationId),
                      eq(checks.checkId, after.value),
                    ),
                  )
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${checks.checkedAt}, ${checks.checkId}) < (${cursor.checkedAt}, ${cursor.checkId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(checks)
                .where(and(...filters))
                .orderBy(desc(checks.checkedAt), desc(checks.checkId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toCheckRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.checkId ?? null) : null,
            };
          }),
        recordAction: (row) =>
          run(
            db
              .insert(actions)
              .values({
                actionId: row.actionId,
                workspaceId: row.workspaceId,
                automationId: row.automationId,
                runId: row.runId,
                stepType: row.stepType,
                subjectId: row.subjectId,
                status: row.status,
                errorCode: row.errorCode,
                executedAt: toDate(row.executedAt),
              })
              .onConflictDoUpdate({
                target: actions.actionId,
                set: {
                  status: row.status,
                  errorCode: row.errorCode,
                  executedAt: toDate(row.executedAt),
                },
              }),
          ).pipe(Effect.asVoid),
        pageActions: ({ workspaceId, automationId, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(actions.workspaceId, workspaceId),
              ...Option.match(automationId, {
                onNone: () => [],
                onSome: (id) => [eq(actions.automationId, id)],
              }),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ executedAt: actions.executedAt, actionId: actions.actionId })
                  .from(actions)
                  .where(and(...filters, eq(actions.actionId, after.value)))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${actions.executedAt}, ${actions.actionId}) < (${cursor.executedAt}, ${cursor.actionId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(actions)
                .where(and(...filters))
                .orderBy(desc(actions.executedAt), desc(actions.actionId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toActionRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.actionId ?? null) : null,
            };
          }),
        countActionsOnDay: ({ workspaceId, automationId, dayUtc }) => {
          const start = DateTime.makeUnsafe(`${dayUtc}T00:00:00Z`);
          const end = DateTime.add(start, { days: 1 });
          return Effect.map(
            run(
              db
                .select({ total: count() })
                .from(actions)
                .where(
                  and(
                    eq(actions.workspaceId, workspaceId),
                    eq(actions.automationId, automationId),
                    eq(actions.status, "succeeded"),
                    gte(actions.executedAt, toDate(start)),
                    lt(actions.executedAt, toDate(end)),
                  ),
                ),
            ),
            (rows) => rows[0]?.total ?? 0,
          );
        },
        lastCooldownAt: ({ automationId, subjectKey }) =>
          Effect.map(
            run(
              db
                .select({ at: cooldowns.at })
                .from(cooldowns)
                .where(
                  and(
                    eq(cooldowns.automationId, automationId),
                    eq(cooldowns.subjectKey, subjectKey),
                  ),
                )
                .limit(1),
            ),
            (rows) => {
              const first = rows[0];
              return first === undefined ? null : DateTime.makeUnsafe(first.at);
            },
          ),
        markCooldown: ({ workspaceId, automationId, subjectKey, at }) =>
          run(
            db
              .insert(cooldowns)
              .values({ workspaceId, automationId, subjectKey, at: toDate(at) })
              .onConflictDoUpdate({
                target: [cooldowns.automationId, cooldowns.subjectKey],
                set: { at: toDate(at) },
              }),
          ).pipe(Effect.asVoid),
        markAutomatedOutput: ({ workspaceId, outputId, at }) =>
          run(
            db
              .insert(automatedOutputs)
              .values({ workspaceId, outputId, at: toDate(at) })
              .onConflictDoNothing({
                target: [automatedOutputs.workspaceId, automatedOutputs.outputId],
              }),
          ).pipe(Effect.asVoid),
        isAutomatedOutput: (workspaceId, outputId) =>
          Effect.map(
            run(
              db
                .select({ outputId: automatedOutputs.outputId })
                .from(automatedOutputs)
                .where(
                  and(
                    eq(automatedOutputs.workspaceId, workspaceId),
                    eq(automatedOutputs.outputId, outputId),
                  ),
                )
                .limit(1),
            ),
            (rows) => rows.length > 0,
          ),
        lastScheduleTickAt: (automationId) =>
          Effect.map(
            run(
              db
                .select({ at: scheduleTicks.at })
                .from(scheduleTicks)
                .where(eq(scheduleTicks.automationId, automationId))
                .limit(1),
            ),
            (rows) => {
              const first = rows[0];
              return first === undefined ? null : DateTime.makeUnsafe(first.at);
            },
          ),
        markScheduleTick: ({ workspaceId, automationId, at }) =>
          run(
            db
              .insert(scheduleTicks)
              .values({ workspaceId, automationId, at: toDate(at) })
              .onConflictDoUpdate({
                target: scheduleTicks.automationId,
                set: { at: sql`excluded.at` },
              }),
          ).pipe(Effect.asVoid),
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(db.delete(runs).where(eq(runs.workspaceId, workspaceId))),
              run(db.delete(checks).where(eq(checks.workspaceId, workspaceId))),
              run(db.delete(actions).where(eq(actions.workspaceId, workspaceId))),
              run(db.delete(cooldowns).where(eq(cooldowns.workspaceId, workspaceId))),
              run(db.delete(automatedOutputs).where(eq(automatedOutputs.workspaceId, workspaceId))),
              run(db.delete(scheduleTicks).where(eq(scheduleTicks.workspaceId, workspaceId))),
            ],
            { concurrency: 1, discard: true },
          ),
      });
    }),
  );

/** Postgres implementation of the `Contacts` port seam (`automations.contacts`). */
export const DrizzleContacts = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    Contacts,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      const getRow = (workspaceId: string, contactId: string) =>
        Effect.map(
          run(
            db
              .select()
              .from(contacts)
              .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.contactId, contactId)))
              .limit(1),
          ),
          (rows): ContactRecord | null => {
            const first = rows[0];
            if (first === undefined) return null;
            return {
              contactId: first.contactId,
              tags: Array.isArray(first.tags) ? (first.tags as ReadonlyArray<string>) : [],
              fields: Predicate.isObjectOrArray(first.fields)
                ? (first.fields as Record<string, string | number | boolean | null>)
                : {},
              socialAccountId: first.socialAccountId,
              conversationId: first.conversationId,
              platform: first.platform,
              lastInboundAt: first.lastInboundAt,
            };
          },
        );
      const upsert = (workspaceId: string, record: ContactRecord) =>
        run(
          db
            .insert(contacts)
            .values({
              workspaceId,
              contactId: record.contactId,
              tags: record.tags,
              fields: record.fields,
              socialAccountId: record.socialAccountId,
              conversationId: record.conversationId,
              platform: record.platform,
              lastInboundAt: record.lastInboundAt,
            })
            .onConflictDoUpdate({
              target: [contacts.workspaceId, contacts.contactId],
              set: {
                tags: record.tags,
                fields: record.fields,
                socialAccountId: record.socialAccountId,
                conversationId: record.conversationId,
                platform: record.platform,
                lastInboundAt: record.lastInboundAt,
              },
            }),
        ).pipe(Effect.asVoid);

      return Contacts.of({
        getContact: (workspaceId, contactId) => getRow(workspaceId, contactId),
        addTag: (workspaceId, contactId, tag) =>
          Effect.gen(function* () {
            const existing = (yield* getRow(workspaceId, contactId)) ?? {
              contactId,
              tags: [],
              fields: {},
              socialAccountId: null,
              conversationId: null,
              platform: null,
              lastInboundAt: null,
            };
            if (!existing.tags.includes(tag)) {
              yield* upsert(workspaceId, { ...existing, tags: [...existing.tags, tag] });
            }
          }),
        removeTag: (workspaceId, contactId, tag) =>
          Effect.gen(function* () {
            const existing = yield* getRow(workspaceId, contactId);
            if (existing !== null) {
              yield* upsert(workspaceId, {
                ...existing,
                tags: existing.tags.filter((t) => t !== tag),
              });
            }
          }),
        setField: (workspaceId, contactId, field, value) =>
          Effect.gen(function* () {
            const existing = (yield* getRow(workspaceId, contactId)) ?? {
              contactId,
              tags: [],
              fields: {},
              socialAccountId: null,
              conversationId: null,
              platform: null,
              lastInboundAt: null,
            };
            yield* upsert(workspaceId, {
              ...existing,
              fields: { ...existing.fields, [field]: value },
            });
          }),
        removeWorkspace: (workspaceId) =>
          run(db.delete(contacts).where(eq(contacts.workspaceId, workspaceId))).pipe(Effect.asVoid),
      });
    }),
  );

const decodeSequenceRow = Schema.decodeUnknownEffect(SequenceRow);
const decodeEnrollmentRow = Schema.decodeUnknownEffect(EnrollmentRow);

const toSequenceRow = (row: typeof sequences.$inferSelect) =>
  decodeSequenceRow({
    sequenceId: row.sequenceId,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    status: row.status,
    version: row.version,
    spec: row.spec,
    createdAt: DateTime.makeUnsafe(row.createdAt),
    updatedAt: DateTime.makeUnsafe(row.updatedAt),
  }).pipe(Effect.orDie);

const toEnrollmentRow = (row: typeof enrollments.$inferSelect) =>
  decodeEnrollmentRow({
    enrollmentId: row.enrollmentId,
    workspaceId: row.workspaceId,
    sequenceId: row.sequenceId,
    contactId: row.contactId,
    socialAccountId: row.socialAccountId,
    conversationId: row.conversationId,
    platform: row.platform,
    status: row.status,
    cycle: row.cycle,
    currentStepIndex: row.currentStepIndex,
    totalSteps: row.totalSteps,
    nextDueAt: row.nextDueAt === null ? null : DateTime.makeUnsafe(row.nextDueAt),
    stopReason: row.stopReason,
    enrolledAt: DateTime.makeUnsafe(row.enrolledAt),
    updatedAt: DateTime.makeUnsafe(row.updatedAt),
  }).pipe(Effect.orDie);

/** Postgres implementation of `SequenceStore` (`automations.sequences` & `automations.enrollments`). */
export const DrizzleSequenceStore = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    SequenceStore,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return SequenceStore.of({
        putSequence: (row) =>
          run(
            db
              .insert(sequences)
              .values({
                sequenceId: row.sequenceId,
                workspaceId: row.workspaceId,
                name: row.name,
                description: row.description,
                status: row.status,
                version: row.version,
                spec: row.spec,
                createdAt: toDate(row.createdAt),
                updatedAt: toDate(row.updatedAt),
              })
              .onConflictDoUpdate({
                target: sequences.sequenceId,
                set: {
                  name: sql`excluded.name`,
                  description: sql`excluded.description`,
                  status: sql`excluded.status`,
                  version: sql`excluded.version`,
                  spec: sql`excluded.spec`,
                  updatedAt: sql`excluded.updated_at`,
                },
              }),
          ).pipe(Effect.asVoid),
        getSequence: (sequenceId) =>
          Effect.flatMap(
            run(db.select().from(sequences).where(eq(sequences.sequenceId, sequenceId)).limit(1)),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toSequenceRow(rows[0])),
          ),
        removeSequence: (sequenceId) =>
          run(db.delete(sequences).where(eq(sequences.sequenceId, sequenceId))).pipe(Effect.asVoid),
        pageSequences: ({ workspaceId, status, after, take }) =>
          Effect.gen(function* () {
            const filters = [eq(sequences.workspaceId, workspaceId)];
            if (Option.isSome(status)) filters.push(eq(sequences.status, status.value));
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ createdAt: sequences.createdAt, sequenceId: sequences.sequenceId })
                  .from(sequences)
                  .where(eq(sequences.sequenceId, after.value))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor !== undefined) {
                filters.push(
                  sql`(${sequences.createdAt}, ${sequences.sequenceId}) < (${cursor.createdAt}, ${cursor.sequenceId})`,
                );
              }
            }
            const fetched = yield* run(
              db
                .select()
                .from(sequences)
                .where(and(...filters))
                .orderBy(desc(sequences.createdAt), desc(sequences.sequenceId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toSequenceRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.sequenceId ?? null) : null,
            };
          }),
        ofWorkspaceSequences: (workspaceId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(sequences)
                .where(eq(sequences.workspaceId, workspaceId))
                .orderBy(desc(sequences.createdAt), desc(sequences.sequenceId)),
            ),
            (rows) => Effect.forEach(rows, toSequenceRow, { concurrency: 1 }),
          ),
        putEnrollment: (row) => {
          const cycle = enrollmentCycleOf(row);
          return run(
            db
              .insert(enrollments)
              .values({
                enrollmentId: row.enrollmentId,
                workspaceId: row.workspaceId,
                sequenceId: row.sequenceId,
                contactId: row.contactId,
                socialAccountId: row.socialAccountId,
                conversationId: row.conversationId,
                platform: row.platform,
                status: row.status,
                cycle,
                currentStepIndex: row.currentStepIndex,
                totalSteps: row.totalSteps,
                nextDueAt: row.nextDueAt === null ? null : toDate(row.nextDueAt),
                stopReason: row.stopReason,
                enrolledAt: toDate(row.enrolledAt),
                updatedAt: toDate(row.updatedAt),
              })
              .onConflictDoUpdate({
                target: enrollments.enrollmentId,
                set: {
                  socialAccountId: sql`excluded.social_account_id`,
                  conversationId: sql`excluded.conversation_id`,
                  platform: sql`excluded.platform`,
                  status: sql`excluded.status`,
                  cycle: sql`excluded.cycle`,
                  currentStepIndex: sql`excluded.current_step_index`,
                  totalSteps: sql`excluded.total_steps`,
                  nextDueAt: sql`excluded.next_due_at`,
                  stopReason: sql`excluded.stop_reason`,
                  enrolledAt: sql`excluded.enrolled_at`,
                  updatedAt: sql`excluded.updated_at`,
                },
                setWhere: sql`excluded.cycle > ${enrollments.cycle} OR (excluded.cycle = ${enrollments.cycle} AND ${enrollments.status} = 'active' AND (excluded.status <> 'active' OR excluded.current_step_index > ${enrollments.currentStepIndex} OR (excluded.current_step_index = ${enrollments.currentStepIndex} AND (${enrollments.nextDueAt} IS NULL OR excluded.next_due_at IS NULL OR excluded.next_due_at >= ${enrollments.nextDueAt}))))`,
              }),
          ).pipe(Effect.asVoid);
        },
        getEnrollment: (enrollmentId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(enrollments)
                .where(eq(enrollments.enrollmentId, enrollmentId))
                .limit(1),
            ),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toEnrollmentRow(rows[0])),
          ),
        pageEnrollments: ({ workspaceId, sequenceId, status, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(enrollments.workspaceId, workspaceId),
              eq(enrollments.sequenceId, sequenceId),
            ];
            if (Option.isSome(status)) filters.push(eq(enrollments.status, status.value));
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({
                    enrolledAt: enrollments.enrolledAt,
                    enrollmentId: enrollments.enrollmentId,
                  })
                  .from(enrollments)
                  .where(eq(enrollments.enrollmentId, after.value))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor !== undefined) {
                filters.push(
                  sql`(${enrollments.enrolledAt}, ${enrollments.enrollmentId}) < (${cursor.enrolledAt}, ${cursor.enrollmentId})`,
                );
              }
            }
            const fetched = yield* run(
              db
                .select()
                .from(enrollments)
                .where(and(...filters))
                .orderBy(desc(enrollments.enrolledAt), desc(enrollments.enrollmentId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toEnrollmentRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.enrollmentId ?? null) : null,
            };
          }),
        listDueEnrollments: (now, limit) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(enrollments)
                .where(
                  and(
                    eq(enrollments.status, "active"),
                    isNotNull(enrollments.nextDueAt),
                    lte(enrollments.nextDueAt, toDate(now)),
                  ),
                )
                .orderBy(asc(enrollments.nextDueAt))
                .limit(limit),
            ),
            (rows) => Effect.forEach(rows, toEnrollmentRow, { concurrency: 1 }),
          ),
        claimDueEnrollment: ({
          enrollmentId,
          expectedCycle,
          expectedStepIndex,
          expectedNextDueAt,
          leaseUntil,
          now,
        }) =>
          Effect.flatMap(
            run(
              db
                .update(enrollments)
                .set({
                  nextDueAt: toDate(leaseUntil),
                  updatedAt: toDate(now),
                })
                .where(
                  and(
                    eq(enrollments.enrollmentId, enrollmentId),
                    eq(enrollments.status, "active"),
                    eq(enrollments.cycle, expectedCycle),
                    eq(enrollments.currentStepIndex, expectedStepIndex),
                    eq(enrollments.nextDueAt, toDate(expectedNextDueAt)),
                    lte(enrollments.nextDueAt, toDate(now)),
                  ),
                )
                .returning(),
            ),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toEnrollmentRow(rows[0])),
          ),
        listActiveEnrollmentsForContact: (workspaceId, contactId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(enrollments)
                .where(
                  and(
                    eq(enrollments.workspaceId, workspaceId),
                    eq(enrollments.contactId, contactId),
                    eq(enrollments.status, "active"),
                  ),
                ),
            ),
            (rows) => Effect.forEach(rows, toEnrollmentRow, { concurrency: 1 }),
          ),
        ofWorkspaceEnrollments: (workspaceId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(enrollments)
                .where(eq(enrollments.workspaceId, workspaceId))
                .orderBy(desc(enrollments.enrolledAt), desc(enrollments.enrollmentId)),
            ),
            (rows) => Effect.forEach(rows, toEnrollmentRow, { concurrency: 1 }),
          ),
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(db.delete(enrollments).where(eq(enrollments.workspaceId, workspaceId))),
              run(db.delete(sequences).where(eq(sequences.workspaceId, workspaceId))),
            ],
            { concurrency: 1, discard: true },
          ),
      });
    }),
  );

const decodeWorkflowRow = Schema.decodeUnknownEffect(WorkflowRow);
const decodeWorkflowExecutionRow = Schema.decodeUnknownEffect(WorkflowExecutionRow);
const decodeWorkflowExecutionEventRow = Schema.decodeUnknownEffect(WorkflowExecutionEventRow);

const toWorkflowRow = (row: typeof workflows.$inferSelect) =>
  decodeWorkflowRow({
    workflowId: row.workflowId,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    triggerType: row.triggerType,
    status: row.status,
    version: row.version,
    spec: row.spec,
    createdAt: DateTime.makeUnsafe(row.createdAt),
    updatedAt: DateTime.makeUnsafe(row.updatedAt),
  }).pipe(Effect.orDie);

const toWorkflowExecutionRow = (row: typeof workflowExecutions.$inferSelect) =>
  decodeWorkflowExecutionRow({
    executionId: row.executionId,
    workspaceId: row.workspaceId,
    workflowId: row.workflowId,
    workflowVersion: row.workflowVersion,
    triggerType: row.triggerType,
    contactId: row.contactId,
    status: row.status,
    testMode: row.testMode,
    currentNodeId: row.currentNodeId,
    waitingKind: row.waitingKind,
    waitingSaveAs: row.waitingSaveAs,
    resumeAt: row.resumeAt === null ? null : DateTime.makeUnsafe(row.resumeAt),
    variables: row.variables,
    stepsExecuted: row.stepsExecuted,
    errorCode: row.errorCode,
    startedAt: DateTime.makeUnsafe(row.startedAt),
    finishedAt: row.finishedAt === null ? null : DateTime.makeUnsafe(row.finishedAt),
  }).pipe(Effect.orDie);

const toWorkflowExecutionEventRow = (row: typeof workflowExecutionEvents.$inferSelect) =>
  decodeWorkflowExecutionEventRow({
    eventId: row.eventId,
    executionId: row.executionId,
    workspaceId: row.workspaceId,
    workflowId: row.workflowId,
    seq: row.seq,
    nodeId: row.nodeId,
    nodeType: row.nodeType,
    status: row.status,
    branch: row.branch,
    detail: row.detail,
    at: DateTime.makeUnsafe(row.at),
  }).pipe(Effect.orDie);

/** Postgres implementation of `WorkflowStore` (`automations.workflows`, executions, events, referrals). */
export const DrizzleWorkflowStore = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    WorkflowStore,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return WorkflowStore.of({
        putWorkflow: (row) =>
          run(
            db
              .insert(workflows)
              .values({
                workflowId: row.workflowId,
                workspaceId: row.workspaceId,
                name: row.name,
                description: row.description,
                triggerType: row.triggerType,
                status: row.status,
                version: row.version,
                spec: row.spec,
                createdAt: toDate(row.createdAt),
                updatedAt: toDate(row.updatedAt),
              })
              .onConflictDoUpdate({
                target: workflows.workflowId,
                set: {
                  name: sql`excluded.name`,
                  description: sql`excluded.description`,
                  triggerType: sql`excluded.trigger_type`,
                  status: sql`excluded.status`,
                  version: sql`excluded.version`,
                  spec: sql`excluded.spec`,
                  updatedAt: sql`excluded.updated_at`,
                },
              }),
          ).pipe(Effect.asVoid),
        getWorkflow: (workflowId) =>
          Effect.flatMap(
            run(db.select().from(workflows).where(eq(workflows.workflowId, workflowId)).limit(1)),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toWorkflowRow(rows[0])),
          ),
        removeWorkflow: (workflowId) =>
          run(db.delete(workflows).where(eq(workflows.workflowId, workflowId))).pipe(Effect.asVoid),
        pageWorkflows: ({ workspaceId, status, triggerType, after, take }) =>
          Effect.gen(function* () {
            const filters = [eq(workflows.workspaceId, workspaceId)];
            if (Option.isSome(status)) filters.push(eq(workflows.status, status.value));
            if (Option.isSome(triggerType)) {
              filters.push(eq(workflows.triggerType, triggerType.value));
            }
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ createdAt: workflows.createdAt, workflowId: workflows.workflowId })
                  .from(workflows)
                  .where(eq(workflows.workflowId, after.value))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor !== undefined) {
                filters.push(
                  sql`(${workflows.createdAt}, ${workflows.workflowId}) < (${cursor.createdAt}, ${cursor.workflowId})`,
                );
              }
            }
            const fetched = yield* run(
              db
                .select()
                .from(workflows)
                .where(and(...filters))
                .orderBy(desc(workflows.createdAt), desc(workflows.workflowId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toWorkflowRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.workflowId ?? null) : null,
            };
          }),
        listActiveByTrigger: (workspaceId, triggerType) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(workflows)
                .where(
                  and(
                    eq(workflows.workspaceId, workspaceId),
                    eq(workflows.status, "active"),
                    eq(workflows.triggerType, triggerType),
                  ),
                )
                .orderBy(desc(workflows.createdAt), desc(workflows.workflowId)),
            ),
            (rows) => Effect.forEach(rows, toWorkflowRow, { concurrency: 1 }),
          ),
        ofWorkspaceWorkflows: (workspaceId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(workflows)
                .where(eq(workflows.workspaceId, workspaceId))
                .orderBy(desc(workflows.createdAt), desc(workflows.workflowId)),
            ),
            (rows) => Effect.forEach(rows, toWorkflowRow, { concurrency: 1 }),
          ),
        putExecution: (row) =>
          run(
            db
              .insert(workflowExecutions)
              .values({
                executionId: row.executionId,
                workspaceId: row.workspaceId,
                workflowId: row.workflowId,
                workflowVersion: row.workflowVersion,
                triggerType: row.triggerType,
                contactId: row.contactId,
                status: row.status,
                testMode: row.testMode,
                currentNodeId: row.currentNodeId,
                waitingKind: row.waitingKind,
                waitingSaveAs: row.waitingSaveAs,
                resumeAt: row.resumeAt === null ? null : toDate(row.resumeAt),
                variables: row.variables,
                stepsExecuted: row.stepsExecuted,
                errorCode: row.errorCode,
                startedAt: toDate(row.startedAt),
                finishedAt: row.finishedAt === null ? null : toDate(row.finishedAt),
              })
              .onConflictDoUpdate({
                target: workflowExecutions.executionId,
                set: {
                  status: sql`excluded.status`,
                  currentNodeId: sql`excluded.current_node_id`,
                  waitingKind: sql`excluded.waiting_kind`,
                  waitingSaveAs: sql`excluded.waiting_save_as`,
                  resumeAt: sql`excluded.resume_at`,
                  variables: sql`excluded.variables`,
                  stepsExecuted: sql`excluded.steps_executed`,
                  errorCode: sql`excluded.error_code`,
                  finishedAt: sql`excluded.finished_at`,
                },
              }),
          ).pipe(Effect.asVoid),
        getExecution: (executionId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(workflowExecutions)
                .where(eq(workflowExecutions.executionId, executionId))
                .limit(1),
            ),
            (rows) =>
              rows[0] === undefined ? Effect.succeed(null) : toWorkflowExecutionRow(rows[0]),
          ),
        claimWaitingExecution: (executionId, expectedWaitingKind, expected) =>
          Effect.flatMap(
            run(
              db
                .update(workflowExecutions)
                .set({
                  status: "running",
                  waitingKind: null,
                  waitingSaveAs: null,
                  resumeAt: null,
                })
                .where(
                  and(
                    eq(workflowExecutions.executionId, executionId),
                    eq(workflowExecutions.status, "waiting"),
                    ...(expectedWaitingKind === undefined
                      ? []
                      : [eq(workflowExecutions.waitingKind, expectedWaitingKind)]),
                    ...(expected?.currentNodeId === undefined
                      ? []
                      : [eq(workflowExecutions.currentNodeId, expected.currentNodeId)]),
                    ...(expected?.stepsExecuted === undefined
                      ? []
                      : [eq(workflowExecutions.stepsExecuted, expected.stepsExecuted)]),
                  ),
                )
                .returning(),
            ),
            (rows) =>
              rows[0] === undefined ? Effect.succeed(null) : toWorkflowExecutionRow(rows[0]),
          ),
        pageExecutions: ({ workspaceId, workflowId, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(workflowExecutions.workspaceId, workspaceId),
              eq(workflowExecutions.workflowId, workflowId),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({
                    startedAt: workflowExecutions.startedAt,
                    executionId: workflowExecutions.executionId,
                  })
                  .from(workflowExecutions)
                  .where(eq(workflowExecutions.executionId, after.value))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor !== undefined) {
                filters.push(
                  sql`(${workflowExecutions.startedAt}, ${workflowExecutions.executionId}) < (${cursor.startedAt}, ${cursor.executionId})`,
                );
              }
            }
            const fetched = yield* run(
              db
                .select()
                .from(workflowExecutions)
                .where(and(...filters))
                .orderBy(desc(workflowExecutions.startedAt), desc(workflowExecutions.executionId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toWorkflowExecutionRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.executionId ?? null) : null,
            };
          }),
        listDueExecutions: (now, limit) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(workflowExecutions)
                .where(
                  and(
                    eq(workflowExecutions.status, "waiting"),
                    isNotNull(workflowExecutions.resumeAt),
                    lte(workflowExecutions.resumeAt, toDate(now)),
                  ),
                )
                .orderBy(asc(workflowExecutions.resumeAt))
                .limit(limit),
            ),
            (rows) => Effect.forEach(rows, toWorkflowExecutionRow, { concurrency: 1 }),
          ),
        listWaitingForReply: (workspaceId, contactId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(workflowExecutions)
                .where(
                  and(
                    eq(workflowExecutions.workspaceId, workspaceId),
                    eq(workflowExecutions.contactId, contactId),
                    eq(workflowExecutions.status, "waiting"),
                    eq(workflowExecutions.waitingKind, "wait_for_reply"),
                  ),
                ),
            ),
            (rows) => Effect.forEach(rows, toWorkflowExecutionRow, { concurrency: 1 }),
          ),
        appendExecutionEvent: (row) =>
          run(
            db
              .insert(workflowExecutionEvents)
              .values({
                eventId: row.eventId,
                executionId: row.executionId,
                workspaceId: row.workspaceId,
                workflowId: row.workflowId,
                seq: row.seq,
                nodeId: row.nodeId,
                nodeType: row.nodeType,
                status: row.status,
                branch: row.branch,
                detail: row.detail,
                at: toDate(row.at),
              })
              .onConflictDoNothing(),
          ).pipe(Effect.asVoid),
        listExecutionEvents: (executionId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(workflowExecutionEvents)
                .where(eq(workflowExecutionEvents.executionId, executionId))
                .orderBy(asc(workflowExecutionEvents.seq)),
            ),
            (rows) => Effect.forEach(rows, toWorkflowExecutionEventRow, { concurrency: 1 }),
          ),
        lastReferralAt: ({ workflowId, contactId, referralKey }) =>
          Effect.map(
            run(
              db
                .select({ at: workflowReferrals.at })
                .from(workflowReferrals)
                .where(
                  and(
                    eq(workflowReferrals.workflowId, workflowId),
                    eq(workflowReferrals.contactId, contactId),
                    eq(workflowReferrals.referralKey, referralKey),
                  ),
                )
                .limit(1),
            ),
            (rows) => (rows[0] === undefined ? null : DateTime.makeUnsafe(rows[0].at)),
          ),
        markReferral: ({ workspaceId, workflowId, contactId, referralKey, at }) =>
          run(
            db
              .insert(workflowReferrals)
              .values({
                workflowId,
                contactId,
                referralKey,
                workspaceId,
                at: toDate(at),
              })
              .onConflictDoUpdate({
                target: [
                  workflowReferrals.workflowId,
                  workflowReferrals.contactId,
                  workflowReferrals.referralKey,
                ],
                set: { at: sql`excluded.at` },
              }),
          ).pipe(Effect.asVoid),
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(
                db
                  .delete(workflowExecutionEvents)
                  .where(eq(workflowExecutionEvents.workspaceId, workspaceId)),
              ),
              run(
                db
                  .delete(workflowExecutions)
                  .where(eq(workflowExecutions.workspaceId, workspaceId)),
              ),
              run(
                db.delete(workflowReferrals).where(eq(workflowReferrals.workspaceId, workspaceId)),
              ),
              run(db.delete(workflows).where(eq(workflows.workspaceId, workspaceId))),
            ],
            { concurrency: 1, discard: true },
          ),
      });
    }),
  );

const decodeAdRuleRow = Schema.decodeUnknownEffect(AdRuleRow);
const decodeAdRuleActivityRow = Schema.decodeUnknownEffect(AdRuleActivityRow);

const toAdRuleRow = (row: typeof adRules.$inferSelect) =>
  decodeAdRuleRow({
    ruleId: row.ruleId,
    workspaceId: row.workspaceId,
    adAccountId: row.adAccountId,
    level: row.level,
    name: row.name,
    description: row.description,
    status: row.status,
    version: row.version,
    spec: row.spec,
    createdAt: DateTime.makeUnsafe(row.createdAt),
    updatedAt: DateTime.makeUnsafe(row.updatedAt),
  }).pipe(Effect.orDie);

const toAdRuleActivityRow = (row: typeof adRuleActivity.$inferSelect) =>
  decodeAdRuleActivityRow({
    activityId: row.activityId,
    workspaceId: row.workspaceId,
    ruleId: row.ruleId,
    adAccountId: row.adAccountId,
    objectId: row.objectId,
    level: row.level,
    action: row.action,
    status: row.status,
    previousState: row.previousState,
    appliedState: row.appliedState,
    budgetRaiseAmount: row.budgetRaiseAmount,
    budgetRaisePercent: row.budgetRaisePercent,
    reason: row.reason,
    executedAt: DateTime.makeUnsafe(row.executedAt),
    undoneAt: row.undoneAt === null ? null : DateTime.makeUnsafe(row.undoneAt),
  }).pipe(Effect.orDie);

/** Postgres implementation of `AdRuleStore` (`automations.ad_rules`, `ad_rule_activity`). */
export const DrizzleAdRuleStore = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    AdRuleStore,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return AdRuleStore.of({
        putRule: (row) =>
          run(
            db
              .insert(adRules)
              .values({
                ruleId: row.ruleId,
                workspaceId: row.workspaceId,
                adAccountId: row.adAccountId,
                level: row.level,
                name: row.name,
                description: row.description,
                status: row.status,
                version: row.version,
                spec: row.spec,
                createdAt: toDate(row.createdAt),
                updatedAt: toDate(row.updatedAt),
              })
              .onConflictDoUpdate({
                target: adRules.ruleId,
                set: {
                  adAccountId: row.adAccountId,
                  level: row.level,
                  name: row.name,
                  description: row.description,
                  status: row.status,
                  version: row.version,
                  spec: row.spec,
                  updatedAt: toDate(row.updatedAt),
                },
              }),
          ).pipe(Effect.asVoid),
        getRule: (ruleId) =>
          Effect.flatMap(
            run(db.select().from(adRules).where(eq(adRules.ruleId, ruleId)).limit(1)),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toAdRuleRow(rows[0])),
          ),
        removeRule: (ruleId) =>
          run(db.delete(adRules).where(eq(adRules.ruleId, ruleId))).pipe(Effect.asVoid),
        pageRules: ({ workspaceId, status, adAccountId, level, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(adRules.workspaceId, workspaceId),
              ...Option.match(status, { onNone: () => [], onSome: (s) => [eq(adRules.status, s)] }),
              ...Option.match(adAccountId, {
                onNone: () => [],
                onSome: (id) => [eq(adRules.adAccountId, id)],
              }),
              ...Option.match(level, { onNone: () => [], onSome: (l) => [eq(adRules.level, l)] }),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ createdAt: adRules.createdAt, ruleId: adRules.ruleId })
                  .from(adRules)
                  .where(and(...filters, eq(adRules.ruleId, after.value)))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${adRules.createdAt}, ${adRules.ruleId}) < (${cursor.createdAt}, ${cursor.ruleId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(adRules)
                .where(and(...filters))
                .orderBy(desc(adRules.createdAt), desc(adRules.ruleId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toAdRuleRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.ruleId ?? null) : null,
            };
          }),
        // Drawn anew each time it runs: the query is built when it runs.
        listActiveRules: Effect.suspend(() =>
          Effect.flatMap(
            run(db.select().from(adRules).where(eq(adRules.status, "active"))),
            (rows) => Effect.forEach(rows, toAdRuleRow, { concurrency: 1 }),
          ),
        ),
        ofWorkspaceRules: (workspaceId) =>
          Effect.flatMap(
            run(db.select().from(adRules).where(eq(adRules.workspaceId, workspaceId))),
            (rows) => Effect.forEach(rows, toAdRuleRow, { concurrency: 1 }),
          ),
        putActivity: (row) =>
          run(
            db
              .insert(adRuleActivity)
              .values({
                activityId: row.activityId,
                workspaceId: row.workspaceId,
                ruleId: row.ruleId,
                adAccountId: row.adAccountId,
                objectId: row.objectId,
                level: row.level,
                action: row.action,
                status: row.status,
                previousState: row.previousState,
                appliedState: row.appliedState,
                budgetRaiseAmount: row.budgetRaiseAmount,
                budgetRaisePercent: row.budgetRaisePercent,
                reason: row.reason,
                executedAt: toDate(row.executedAt),
                undoneAt: row.undoneAt === null ? null : toDate(row.undoneAt),
              })
              .onConflictDoUpdate({
                target: adRuleActivity.activityId,
                set: {
                  status: row.status,
                  reason: row.reason,
                  undoneAt: row.undoneAt === null ? null : toDate(row.undoneAt),
                },
              }),
          ).pipe(Effect.asVoid),
        getActivity: (activityId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(adRuleActivity)
                .where(eq(adRuleActivity.activityId, activityId))
                .limit(1),
            ),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toAdRuleActivityRow(rows[0])),
          ),
        pageActivity: ({ workspaceId, ruleId, adAccountId, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(adRuleActivity.workspaceId, workspaceId),
              ...Option.match(ruleId, {
                onNone: () => [],
                onSome: (id) => [eq(adRuleActivity.ruleId, id)],
              }),
              ...Option.match(adAccountId, {
                onNone: () => [],
                onSome: (id) => [eq(adRuleActivity.adAccountId, id)],
              }),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({
                    executedAt: adRuleActivity.executedAt,
                    activityId: adRuleActivity.activityId,
                  })
                  .from(adRuleActivity)
                  .where(and(...filters, eq(adRuleActivity.activityId, after.value)))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${adRuleActivity.executedAt}, ${adRuleActivity.activityId}) < (${cursor.executedAt}, ${cursor.activityId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(adRuleActivity)
                .where(and(...filters))
                .orderBy(desc(adRuleActivity.executedAt), desc(adRuleActivity.activityId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toAdRuleActivityRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.activityId ?? null) : null,
            };
          }),
        sumDailyRaises: ({ workspaceId, adAccountId, dayUtc }) => {
          const start = DateTime.makeUnsafe(`${dayUtc}T00:00:00Z`);
          const end = DateTime.add(start, { days: 1 });
          return Effect.map(
            run(
              db
                .select({
                  amount: adRuleActivity.budgetRaiseAmount,
                  percent: adRuleActivity.budgetRaisePercent,
                })
                .from(adRuleActivity)
                .where(
                  and(
                    eq(adRuleActivity.workspaceId, workspaceId),
                    eq(adRuleActivity.adAccountId, adAccountId),
                    eq(adRuleActivity.status, "applied"),
                    gte(adRuleActivity.executedAt, toDate(start)),
                    lt(adRuleActivity.executedAt, toDate(end)),
                  ),
                ),
            ),
            (rows) => {
              let totalAmount = 0;
              let totalPercent = 0;
              for (const r of rows) {
                totalAmount += r.amount;
                totalPercent += r.percent;
              }
              return { totalAmount, totalPercent };
            },
          );
        },
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(db.delete(adRuleActivity).where(eq(adRuleActivity.workspaceId, workspaceId))),
              run(db.delete(adRules).where(eq(adRules.workspaceId, workspaceId))),
            ],
            { concurrency: 1, discard: true },
          ),
      });
    }),
  );

const decodeApprovalRow = Schema.decodeUnknownEffect(ApprovalRow);
const decodeTemplateRow = Schema.decodeUnknownEffect(TemplateRow);

const toApprovalRow = (row: typeof approvals.$inferSelect) =>
  decodeApprovalRow({
    approvalId: row.approvalId,
    workspaceId: row.workspaceId,
    automationId: row.automationId,
    runId: row.runId,
    stepIndex: row.stepIndex,
    actionType: row.actionType,
    title: row.title,
    summary: row.summary,
    status: row.status,
    decidedBy: row.decidedBy,
    decisionReason: row.decisionReason,
    remainingSteps: row.remainingSteps,
    facts: row.facts,
    subjectId: row.subjectId,
    expiresAt: DateTime.makeUnsafe(row.expiresAt),
    decidedAt: row.decidedAt === null ? null : DateTime.makeUnsafe(row.decidedAt),
    createdAt: DateTime.makeUnsafe(row.createdAt),
  }).pipe(Effect.orDie);

const toTemplateRow = (row: typeof templates.$inferSelect) =>
  decodeTemplateRow({
    templateId: row.templateId,
    workspaceId: row.workspaceId,
    builtIn: false,
    name: row.name,
    description: row.description,
    category: row.category,
    kind: row.kind,
    spec: row.spec,
    tags: row.tags,
    createdAt: DateTime.makeUnsafe(row.createdAt),
    updatedAt: DateTime.makeUnsafe(row.updatedAt),
  }).pipe(Effect.orDie);

/** Postgres implementation of `ApprovalStore` (`automations.approvals`). */
export const DrizzleApprovalStore = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    ApprovalStore,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return ApprovalStore.of({
        insertApprovalIfAbsent: (row) =>
          run(
            db
              .insert(approvals)
              .values({
                approvalId: row.approvalId,
                workspaceId: row.workspaceId,
                automationId: row.automationId,
                runId: row.runId,
                stepIndex: row.stepIndex,
                actionType: row.actionType,
                title: row.title,
                summary: row.summary,
                status: row.status,
                decidedBy: row.decidedBy,
                decisionReason: row.decisionReason,
                remainingSteps: row.remainingSteps,
                facts: row.facts,
                subjectId: row.subjectId,
                expiresAt: toDate(row.expiresAt),
                decidedAt: row.decidedAt === null ? null : toDate(row.decidedAt),
                createdAt: toDate(row.createdAt),
              })
              .onConflictDoNothing({ target: approvals.approvalId }),
          ).pipe(Effect.asVoid),
        putApproval: (row) =>
          run(
            db
              .insert(approvals)
              .values({
                approvalId: row.approvalId,
                workspaceId: row.workspaceId,
                automationId: row.automationId,
                runId: row.runId,
                stepIndex: row.stepIndex,
                actionType: row.actionType,
                title: row.title,
                summary: row.summary,
                status: row.status,
                decidedBy: row.decidedBy,
                decisionReason: row.decisionReason,
                remainingSteps: row.remainingSteps,
                facts: row.facts,
                subjectId: row.subjectId,
                expiresAt: toDate(row.expiresAt),
                decidedAt: row.decidedAt === null ? null : toDate(row.decidedAt),
                createdAt: toDate(row.createdAt),
              })
              .onConflictDoUpdate({
                target: approvals.approvalId,
                set: {
                  status: row.status,
                  decidedBy: sql`COALESCE(${row.decidedBy}, ${approvals.decidedBy})`,
                  decisionReason: sql`COALESCE(${row.decisionReason}, ${approvals.decisionReason})`,
                  decidedAt: sql`COALESCE(${approvals.decidedAt}, ${row.decidedAt === null ? null : toDate(row.decidedAt)})`,
                },
                setWhere: sql`${approvals.status} = 'pending' OR ${approvals.status} = ${row.status}`,
              }),
          ).pipe(Effect.asVoid),
        getApproval: (approvalId) =>
          Effect.flatMap(
            run(db.select().from(approvals).where(eq(approvals.approvalId, approvalId)).limit(1)),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toApprovalRow(rows[0])),
          ),
        pageApprovals: ({ workspaceId, automationId, status, after, take }) =>
          Effect.gen(function* () {
            const filters = [
              eq(approvals.workspaceId, workspaceId),
              eq(approvals.automationId, automationId),
              ...Option.match(status, {
                onNone: () => [],
                onSome: (s) => [eq(approvals.status, s)],
              }),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ createdAt: approvals.createdAt, approvalId: approvals.approvalId })
                  .from(approvals)
                  .where(and(...filters, eq(approvals.approvalId, after.value)))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${approvals.createdAt}, ${approvals.approvalId}) < (${cursor.createdAt}, ${cursor.approvalId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(approvals)
                .where(and(...filters))
                .orderBy(desc(approvals.createdAt), desc(approvals.approvalId))
                .limit(take + 1),
            );
            const entries = yield* Effect.forEach(fetched.slice(0, take), toApprovalRow, {
              concurrency: 1,
            });
            return {
              entries,
              cursor: fetched.length > take ? (entries.at(-1)?.approvalId ?? null) : null,
            };
          }),
        listExpiredPending: (now, limit) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(approvals)
                .where(and(eq(approvals.status, "pending"), lte(approvals.expiresAt, toDate(now))))
                .orderBy(asc(approvals.expiresAt))
                .limit(limit),
            ),
            (rows) => Effect.forEach(rows, toApprovalRow, { concurrency: 1 }),
          ),
        ofWorkspace: (workspaceId) =>
          Effect.flatMap(
            run(db.select().from(approvals).where(eq(approvals.workspaceId, workspaceId))),
            (rows) => Effect.forEach(rows, toApprovalRow, { concurrency: 1 }),
          ),
        removeWorkspace: (workspaceId) =>
          run(db.delete(approvals).where(eq(approvals.workspaceId, workspaceId))).pipe(
            Effect.asVoid,
          ),
      });
    }),
  );

/** Postgres implementation of `TemplateStore` (`automations.templates` merged with built-in templates). */
export const DrizzleTemplateStore = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    TemplateStore,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      const builtInMap = new Map(builtInTemplates.map((t) => [t.templateId, t]));
      return TemplateStore.of({
        putTemplate: (row) =>
          row.workspaceId === null
            ? Effect.void
            : run(
                db
                  .insert(templates)
                  .values({
                    templateId: row.templateId,
                    workspaceId: row.workspaceId,
                    name: row.name,
                    description: row.description,
                    category: row.category,
                    kind: row.kind,
                    spec: row.spec,
                    tags: [...row.tags],
                    createdAt: toDate(row.createdAt),
                    updatedAt: toDate(row.updatedAt),
                  })
                  .onConflictDoUpdate({
                    target: templates.templateId,
                    set: {
                      name: row.name,
                      description: row.description,
                      category: row.category,
                      spec: row.spec,
                      tags: [...row.tags],
                      updatedAt: toDate(row.updatedAt),
                    },
                  }),
              ).pipe(Effect.asVoid),
        getTemplate: (workspaceId, templateId) => {
          const bi = builtInMap.get(templateId);
          if (bi !== undefined) return Effect.succeed(bi);
          return Effect.flatMap(
            run(
              db
                .select()
                .from(templates)
                .where(
                  and(eq(templates.workspaceId, workspaceId), eq(templates.templateId, templateId)),
                )
                .limit(1),
            ),
            (rows) => (rows[0] === undefined ? Effect.succeed(null) : toTemplateRow(rows[0])),
          );
        },
        removeTemplate: (workspaceId, templateId) =>
          Effect.map(
            run(
              db
                .delete(templates)
                .where(
                  and(eq(templates.workspaceId, workspaceId), eq(templates.templateId, templateId)),
                )
                .returning({ id: templates.templateId }),
            ),
            (rows) => rows.length > 0,
          ),
        pageTemplates: ({ workspaceId, kind, category, includeBuiltIn, after, take }) =>
          Effect.gen(function* () {
            const biFiltered = includeBuiltIn
              ? builtInTemplates.filter(
                  (t) =>
                    Option.match(kind, { onNone: () => true, onSome: (k) => t.kind === k }) &&
                    Option.match(category, { onNone: () => true, onSome: (c) => t.category === c }),
                )
              : [];
            if (
              Option.isSome(after) &&
              builtInTemplates.some((t) => t.templateId === after.value)
            ) {
              const idx = biFiltered.findIndex((t) => t.templateId === after.value);
              const start = idx === -1 ? biFiltered.length : idx + 1;
              const slice = biFiltered.slice(start, start + take + 1);
              const entries = slice.slice(0, take);
              return {
                entries,
                cursor: slice.length > take ? (entries.at(-1)?.templateId ?? null) : null,
              };
            }
            const filters = [
              eq(templates.workspaceId, workspaceId),
              ...Option.match(kind, { onNone: () => [], onSome: (k) => [eq(templates.kind, k)] }),
              ...Option.match(category, {
                onNone: () => [],
                onSome: (c) => [eq(templates.category, c)],
              }),
            ];
            if (Option.isSome(after)) {
              const cursorRows = yield* run(
                db
                  .select({ createdAt: templates.createdAt, templateId: templates.templateId })
                  .from(templates)
                  .where(and(...filters, eq(templates.templateId, after.value)))
                  .limit(1),
              );
              const cursor = cursorRows[0];
              if (cursor === undefined) return { entries: [], cursor: null };
              filters.push(
                sql`(${templates.createdAt}, ${templates.templateId}) < (${cursor.createdAt}, ${cursor.templateId})`,
              );
            }
            const fetched = yield* run(
              db
                .select()
                .from(templates)
                .where(and(...filters))
                .orderBy(desc(templates.createdAt), desc(templates.templateId))
                .limit(take + 1),
            );
            const wsTemplates = yield* Effect.forEach(fetched.slice(0, take), toTemplateRow, {
              concurrency: 1,
            });
            if (fetched.length > take) {
              return {
                entries: wsTemplates,
                cursor: wsTemplates.at(-1)?.templateId ?? null,
              };
            }
            const remaining = take - wsTemplates.length;
            const entries = [...wsTemplates, ...biFiltered.slice(0, remaining)];
            const hasMore = biFiltered.length > remaining;
            return {
              entries,
              cursor: hasMore ? (entries.at(-1)?.templateId ?? null) : null,
            };
          }),
        removeWorkspace: (workspaceId) =>
          run(db.delete(templates).where(eq(templates.workspaceId, workspaceId))).pipe(
            Effect.asVoid,
          ),
      });
    }),
  );

/** Every automations store on Postgres. */
export const DrizzleAutomationsStores = <E, R>(url: Url<E, R>) =>
  Layer.mergeAll(
    DrizzleAutomationIndex(url),
    DrizzleSequenceStore(url),
    DrizzleWorkflowStore(url),
    DrizzleAdRuleStore(url),
    DrizzleApprovalStore(url),
    DrizzleTemplateStore(url),
    DrizzleRunStore(url),
    DrizzleContacts(url),
  );
