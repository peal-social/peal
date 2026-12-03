import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, desc, eq, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { EntryIndex, EntryRow, cursorOf } from "peal-domain-audit-logs/EntryIndex";
import { logs } from "./schema.ts";

// A row back from Postgres, checked against the model's own row schema: the
// jsonb columns hold whatever was written, and the actor and object ids are
// validated as the memory index's are, so the two stores answer alike.
const decodeRow = Schema.decodeUnknownEffect(EntryRow);

/**
 * The EntryIndex on Postgres, with Drizzle. The pool belongs to this
 * Layer's scope: every query runs in it, so a long-lived process opens one
 * pool and closes it with the Layer. A failed query is a defect, as the
 * port's signature has no error.
 */
export const DrizzleEntryIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    EntryIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
      const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);

      return {
        insert: (rows) =>
          rows.length === 0
            ? Effect.void
            : run(
                db
                  .insert(logs)
                  .values(
                    rows.map((row) => ({
                      id: row.id,
                      workspaceId: row.workspaceId,
                      day: row.day,
                      occurredAt: new Date(DateTime.toEpochMillis(row.occurredAt)),
                      action: row.action,
                      result: row.result,
                      reason: row.reason,
                      surface: row.surface,
                      actorType: row.actor.type,
                      actorId: row.actor.id,
                      targets: row.targets,
                      requestId: row.requestId,
                    })),
                  )
                  .onConflictDoNothing({ target: logs.id }),
              ).pipe(Effect.asVoid),
        removeDay: (day) => run(db.delete(logs).where(eq(logs.day, day))).pipe(Effect.asVoid),
        removeWorkspace: (workspaceId) =>
          run(db.delete(logs).where(eq(logs.workspaceId, workspaceId))).pipe(Effect.asVoid),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(logs)
                .where(
                  and(
                    eq(logs.workspaceId, workspaceId),
                    ...Option.match(filter.action, {
                      onNone: () => [],
                      onSome: (action) => [eq(logs.action, action)],
                    }),
                    ...Option.match(filter.actorId, {
                      onNone: () => [],
                      onSome: (id) => [eq(logs.actorId, id)],
                    }),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${logs.occurredAt}, ${logs.id}) < (${new Date(end.occurredAt).toISOString()}::timestamptz, ${end.id})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(logs.occurredAt), desc(logs.id))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(
              rows.slice(0, page.take),
              ({ actorType, actorId, ...row }) =>
                decodeRow({
                  ...row,
                  actor: { type: actorType, id: actorId },
                  occurredAt: DateTime.makeUnsafe(row.occurredAt),
                }).pipe(Effect.orDie),
            );
            const last = entries.at(-1);
            return {
              entries,
              cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null,
            };
          }),
      };
    }),
  );
