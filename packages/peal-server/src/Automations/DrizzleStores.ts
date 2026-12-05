import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, count, desc, eq, gte, lt, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { AutomationIndex, AutomationRow } from "peal-domain-automations/Automation/AutomationIndex";
import { type ContactRecord, Contacts } from "peal-domain-automations/Ports/Contacts";
import { ActionRow, CheckRow, RunRow, RunStore } from "peal-domain-automations/Run/RunStore";
import {
  actions,
  automatedOutputs,
  checks,
  contacts,
  cooldowns,
  rules,
  runs,
  scheduleTicks,
} from "./schema.ts";

const runner = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  return <A, E, R>(query: Effect.Effect<A, E, R>) => query.pipe(Scope.provide(scope), Effect.orDie);
});

type Url<E, R> = Effect.Effect<Redacted.Redacted<string>, E, R>;

const decodeAutomationRow = Schema.decodeUnknownEffect(AutomationRow);
const decodeRunRow = Schema.decodeUnknownEffect(RunRow);
const decodeCheckRow = Schema.decodeUnknownEffect(CheckRow);
const decodeActionRow = Schema.decodeUnknownEffect(ActionRow);
const toDate = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));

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
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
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
            const rows = yield* run(
              db
                .select()
                .from(rules)
                .where(
                  and(
                    eq(rules.workspaceId, workspaceId),
                    ...Option.match(kind, { onNone: () => [], onSome: (k) => [eq(rules.kind, k)] }),
                    ...Option.match(status, {
                      onNone: () => [],
                      onSome: (s) => [eq(rules.status, s)],
                    }),
                  ),
                )
                .orderBy(desc(rules.createdAt), desc(rules.automationId)),
            );
            const all = yield* Effect.forEach(rows, toAutomationRow);
            const start = Option.match(after, {
              onNone: () => 0,
              onSome: (cursor) => {
                const idx = all.findIndex((r) => r.automationId === cursor);
                return idx === -1 ? all.length : idx + 1;
              },
            });
            const slice = all.slice(start, start + take + 1);
            const entries = slice.slice(0, take);
            return {
              entries,
              cursor: slice.length > take ? (entries.at(-1)?.automationId ?? null) : null,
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
            (rows) => Effect.forEach(rows, toAutomationRow),
          ),
        listActiveScheduled: () =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(rules)
                .where(and(eq(rules.status, "active"), eq(rules.kind, "schedule")))
                .orderBy(desc(rules.createdAt), desc(rules.automationId)),
            ),
            (rows) => Effect.forEach(rows, toAutomationRow),
          ),
        ofWorkspace: (workspaceId) =>
          Effect.flatMap(
            run(db.select().from(rules).where(eq(rules.workspaceId, workspaceId))),
            (rows) => Effect.forEach(rows, toAutomationRow),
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
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return RunStore.of({
        putRun: (row) =>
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
              .onConflictDoUpdate({
                target: runs.runId,
                set: {
                  status: row.status,
                  steps: row.steps,
                  errorCode: row.errorCode,
                  finishedAt: row.finishedAt === null ? null : toDate(row.finishedAt),
                },
              }),
          ).pipe(Effect.asVoid),
        getRun: (runId) =>
          Effect.gen(function* () {
            const found = yield* run(db.select().from(runs).where(eq(runs.runId, runId)).limit(1));
            const first = found[0];
            return first === undefined ? null : yield* toRunRow(first);
          }),
        pageRuns: ({ workspaceId, automationId, after, take }) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(runs)
                .where(and(eq(runs.workspaceId, workspaceId), eq(runs.automationId, automationId)))
                .orderBy(desc(runs.startedAt), desc(runs.runId)),
            );
            const all = yield* Effect.forEach(rows, toRunRow);
            const start = Option.match(after, {
              onNone: () => 0,
              onSome: (cursor) => {
                const idx = all.findIndex((r) => r.runId === cursor);
                return idx === -1 ? all.length : idx + 1;
              },
            });
            const slice = all.slice(start, start + take + 1);
            const entries = slice.slice(0, take);
            return {
              entries,
              cursor: slice.length > take ? (entries.at(-1)?.runId ?? null) : null,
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
            const rows = yield* run(
              db
                .select()
                .from(checks)
                .where(
                  and(eq(checks.workspaceId, workspaceId), eq(checks.automationId, automationId)),
                )
                .orderBy(desc(checks.checkedAt), desc(checks.checkId)),
            );
            const all = yield* Effect.forEach(rows, toCheckRow);
            const start = Option.match(after, {
              onNone: () => 0,
              onSome: (cursor) => {
                const idx = all.findIndex((c) => c.checkId === cursor);
                return idx === -1 ? all.length : idx + 1;
              },
            });
            const slice = all.slice(start, start + take + 1);
            const entries = slice.slice(0, take);
            return {
              entries,
              cursor: slice.length > take ? (entries.at(-1)?.checkId ?? null) : null,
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
            const rows = yield* run(
              db
                .select()
                .from(actions)
                .where(
                  and(
                    eq(actions.workspaceId, workspaceId),
                    ...Option.match(automationId, {
                      onNone: () => [],
                      onSome: (id) => [eq(actions.automationId, id)],
                    }),
                  ),
                )
                .orderBy(desc(actions.executedAt), desc(actions.actionId)),
            );
            const all = yield* Effect.forEach(rows, toActionRow);
            const start = Option.match(after, {
              onNone: () => 0,
              onSome: (cursor) => {
                const idx = all.findIndex((a) => a.actionId === cursor);
                return idx === -1 ? all.length : idx + 1;
              },
            });
            const slice = all.slice(start, start + take + 1);
            const entries = slice.slice(0, take);
            return {
              entries,
              cursor: slice.length > take ? (entries.at(-1)?.actionId ?? null) : null,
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
            { discard: true },
          ),
      });
    }),
  );

/** Postgres implementation of the `Contacts` port seam (`automations.contacts`). */
export const DrizzleContacts = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    Contacts,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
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
              fields:
                first.fields !== null && typeof first.fields === "object"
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

/** Every automations store on Postgres. */
export const DrizzleAutomationsStores = <E, R>(url: Url<E, R>) =>
  Layer.mergeAll(DrizzleAutomationIndex(url), DrizzleRunStore(url), DrizzleContacts(url));
