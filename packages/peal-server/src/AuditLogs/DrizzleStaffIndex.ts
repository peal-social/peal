import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, arrayContains, desc, eq, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { StaffIndex, StaffRow, staffCursorOf } from "peal-domain-audit-logs/Staff/StaffIndex";
import { staffEntries } from "./schema.ts";

// A row back from Postgres, checked against the model's own row schema, so
// the two stores answer alike.
const decodeRow = Schema.decodeUnknownEffect(StaffRow);

/**
 * The StaffIndex on Postgres, with Drizzle. The pool belongs to this
 * Layer's scope. A failed query is a defect, as the port's signature has no
 * error.
 */
export const DrizzleStaffIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    StaffIndex,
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
                  .insert(staffEntries)
                  .values(
                    rows.map((row) => ({
                      id: row.id,
                      day: row.day,
                      occurredAt: new Date(DateTime.toEpochMillis(row.occurredAt)),
                      staffId: row.staffId,
                      action: row.action,
                      reason: row.reason,
                      result: row.result,
                      refusal: row.refusal,
                      surface: row.surface,
                      targets: row.targets,
                      targetIds: row.targets.map((target) => target.id),
                      requestId: row.requestId,
                    })),
                  )
                  .onConflictDoNothing({ target: staffEntries.id }),
              ).pipe(Effect.asVoid),
        removeDay: (day) =>
          run(db.delete(staffEntries).where(eq(staffEntries.day, day))).pipe(Effect.asVoid),
        page: (filter, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(staffEntries)
                .where(
                  and(
                    ...Option.match(filter.staffId, {
                      onNone: () => [],
                      onSome: (id) => [eq(staffEntries.staffId, id)],
                    }),
                    ...Option.match(filter.targetId, {
                      onNone: () => [],
                      onSome: (id) => [arrayContains(staffEntries.targetIds, [id])],
                    }),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${staffEntries.occurredAt}, ${staffEntries.id}) < (${new Date(end.occurredAt).toISOString()}::timestamptz, ${end.id})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(staffEntries.occurredAt), desc(staffEntries.id))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(
              rows.slice(0, page.take),
              ({ targetIds: _, ...row }) =>
                decodeRow({ ...row, occurredAt: DateTime.makeUnsafe(row.occurredAt) }).pipe(
                  Effect.orDie,
                ),
            );
            const last = entries.at(-1);
            return {
              entries,
              cursor: rows.length > page.take && last !== undefined ? staffCursorOf(last) : null,
            };
          }),
      };
    }),
  );
