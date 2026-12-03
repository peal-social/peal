import * as Domain from "@alchemy.run/domain";
import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { type Column, and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { cursorOf, type PageEnd } from "peal-domain-legal/Cursor";
import { HoldIndex, HoldRow, normalizedEmail } from "peal-domain-legal/Hold/HoldIndex";
import { Connection } from "peal-domain-legal/Journal/Connection";
import { Journal } from "peal-domain-legal/Journal/Journal";
import { RequestIndex, RequestRow } from "peal-domain-legal/Request/RequestIndex";
import { oldestConnectionAt } from "peal-domain-legal/Retention";
import { connections, holds, keys, requests } from "./schema.ts";

const toDate = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));
const toDateTime = (at: Date) => DateTime.makeUnsafe(at);
const orNull = (at: Date | null) => (at === null ? null : toDateTime(at));

// Rows back from Postgres, checked against the model's own schemas, so the
// Postgres stores and the memory ones answer alike.
const decodeConnection = Schema.decodeUnknownEffect(Connection);
const decodeHold = Schema.decodeUnknownEffect(HoldRow);
const decodeRequest = Schema.decodeUnknownEffect(RequestRow);

/** Runs each query in the Layer's scope, which owns the pool; a failed query is a defect, as the ports have no error. */
const runner = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  return <A, E, R>(query: Effect.Effect<A, E, R>) => query.pipe(Scope.provide(scope), Effect.orDie);
});

/** Rows after a page's end, newest first: `(at, id) < (end.at, end.id)`. */
const before = (at: Column, id: Column, end: PageEnd) =>
  sql`(${at}, ${id}) < (${new Date(end.at).toISOString()}::timestamptz, ${end.id})`;

/** The connection journal on Postgres (`legal.connections`). */
export const DrizzleJournal = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    Journal,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const decode = (row: typeof connections.$inferSelect) =>
        decodeConnection({ ...row, at: toDateTime(row.at) }).pipe(Effect.orDie);
      return {
        record: (connection) =>
          run(
            db
              .insert(connections)
              .values({ ...connection, at: toDate(connection.at) })
              .onConflictDoNothing({ target: connections.id }),
          ).pipe(Effect.asVoid),
        find: (filter, now) =>
          Effect.gen(function* () {
            const who = [
              ...(filter.userIds.length === 0
                ? []
                : [inArray(connections.userId, [...filter.userIds])]),
              ...(filter.workspaceIds.length === 0
                ? []
                : [inArray(connections.workspaceId, [...filter.workspaceIds])]),
            ];
            if (who.length === 0) return [];
            const rows = yield* run(
              db
                .select()
                .from(connections)
                .where(
                  and(
                    or(...who),
                    gte(connections.at, now.pipe(oldestConnectionAt, toDate)),
                    ...Option.match(filter.since, {
                      onNone: () => [],
                      onSome: (since) => [gte(connections.at, toDate(since))],
                    }),
                    lte(connections.at, toDate(filter.until)),
                  ),
                )
                .orderBy(asc(connections.at), asc(connections.id)),
            );
            return yield* Effect.forEach(rows, decode);
          }),
        page: (userId, now, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(connections)
                .where(
                  and(
                    eq(connections.userId, userId),
                    gte(connections.at, now.pipe(oldestConnectionAt, toDate)),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [before(connections.at, connections.id, end)],
                    }),
                  ),
                )
                .orderBy(desc(connections.at), desc(connections.id))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(rows.slice(0, page.take), decode);
            const last = entries.at(-1);
            return {
              entries,
              cursor:
                rows.length > page.take && last !== undefined ? cursorOf(last.at, last.id) : null,
            };
          }),
        removeBefore: (instant) =>
          run(db.delete(connections).where(lt(connections.at, toDate(instant)))).pipe(
            Effect.asVoid,
          ),
      };
    }),
  );

/** The holds by email address on Postgres (`legal.holds`). */
export const DrizzleHoldIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    HoldIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return {
        put: (row) => {
          const values = {
            userId: row.userId,
            email: normalizedEmail(row.email),
            closedAt: toDate(row.closedAt),
          };
          return run(
            db
              .insert(holds)
              .values(values)
              .onConflictDoUpdate({
                target: holds.userId,
                set: { email: values.email, closedAt: values.closedAt },
              }),
          ).pipe(Effect.asVoid);
        },
        remove: (userId) =>
          run(db.delete(holds).where(eq(holds.userId, userId))).pipe(Effect.asVoid),
        find: (key) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(holds)
                .where(
                  "email" in key
                    ? eq(holds.email, normalizedEmail(key.email))
                    : eq(holds.userId, key.userId),
                )
                .orderBy(asc(holds.closedAt), asc(holds.userId)),
            );
            return yield* Effect.forEach(rows, (row) =>
              decodeHold({ ...row, closedAt: toDateTime(row.closedAt) }).pipe(Effect.orDie),
            );
          }),
      };
    }),
  );

/** The records of the answers on Postgres (`legal.requests`). */
export const DrizzleRequestIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    RequestIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return {
        put: (row) =>
          run(
            db
              .insert(requests)
              .values({
                ...row,
                answeredAt: toDate(row.answeredAt),
                since: row.since === null ? null : toDate(row.since),
                until: row.until === null ? null : toDate(row.until),
              })
              .onConflictDoNothing({ target: requests.requestId }),
          ).pipe(Effect.asVoid),
        count: (requestId, counts) =>
          run(
            db
              .update(requests)
              .set({ accounts: counts.accounts, connections: counts.connections })
              .where(eq(requests.requestId, requestId)),
          ).pipe(Effect.asVoid),
        remove: (requestId) =>
          run(db.delete(requests).where(eq(requests.requestId, requestId))).pipe(Effect.asVoid),
        page: (page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(requests)
                .where(
                  Option.match(page.after, {
                    onNone: () => undefined,
                    onSome: (end) => before(requests.answeredAt, requests.requestId, end),
                  }),
                )
                .orderBy(desc(requests.answeredAt), desc(requests.requestId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(rows.slice(0, page.take), (row) =>
              decodeRequest({
                ...row,
                answeredAt: toDateTime(row.answeredAt),
                since: orNull(row.since),
                until: orNull(row.until),
              }).pipe(Effect.orDie),
            );
            const last = entries.at(-1);
            return {
              entries,
              cursor:
                rows.length > page.take && last !== undefined
                  ? cursorOf(last.answeredAt, last.requestId)
                  : null,
            };
          }),
      };
    }),
  );

/**
 * The legal model's Vault keys on Postgres (`legal.keys`): a key store of
 * its own, so no other model's Vault, and no person's erasure, reaches it.
 * The first key stored for a subject wins, as the port asks.
 */
export const DrizzleLegalKeyStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    Domain.KeyStore,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const get = (subject: string) =>
        run(db.select({ key: keys.key }).from(keys).where(eq(keys.subject, subject))).pipe(
          Effect.map((rows) => Option.fromNullishOr(rows[0]?.key)),
        );
      return {
        get,
        create: (subject, key) =>
          run(
            db.insert(keys).values({ subject, key }).onConflictDoNothing({ target: keys.subject }),
          ).pipe(Effect.andThen(get(subject)), Effect.map(Option.getOrElse(() => key))),
        delete: (subject) =>
          run(db.delete(keys).where(eq(keys.subject, subject))).pipe(Effect.asVoid),
      };
    }),
  );
