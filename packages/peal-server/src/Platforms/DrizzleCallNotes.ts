import { and, eq, gt } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { CallNotes, noteLifetime, notesDown } from "./CallNotes.ts";
import { callNotes } from "./schema.ts";

/**
 * The call notes on Postgres (`platforms.call_notes`). A query that fails
 * is the store not answering: the adapter then sends nothing it would
 * have to find again.
 */
export const DrizzleCallNotes = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    CallNotes,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);

      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(
          Scope.provide(scope),
          Effect.catchCause(() => Effect.fail(notesDown)),
        );
      return CallNotes.of({
        note: (idempotencyKey, note) =>
          Effect.gen(function* () {
            const now = yield* DateTime.now;
            const expiresAt = DateTime.toDateUtc(DateTime.addDuration(now, noteLifetime));
            yield* run(
              db
                .insert(callNotes)
                .values({ idempotencyKey, note, expiresAt })
                .onConflictDoUpdate({ target: callNotes.idempotencyKey, set: { note, expiresAt } }),
            );
          }),
        read: (idempotencyKey) =>
          Effect.gen(function* () {
            const nowUtc = yield* DateTime.now;
            const now = DateTime.toDateUtc(nowUtc);
            const rows = yield* run(
              db
                .select({ note: callNotes.note })
                .from(callNotes)
                .where(
                  and(eq(callNotes.idempotencyKey, idempotencyKey), gt(callNotes.expiresAt, now)),
                ),
            );

            return Option.fromUndefinedOr(rows[0]?.note);
          }),
      });
    }),
  );
