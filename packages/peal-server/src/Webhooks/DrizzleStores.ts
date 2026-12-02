import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { type AnyColumn, and, asc, desc, eq, inArray, isNotNull, lt, notInArray, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { applyChange, cursorOf, DeliveryIndex, Row } from "peal-domain-webhooks/Delivery/DeliveryIndex";
import { CountUnavailable, SendCounts } from "./SendCounts.ts";
import { type HeaderRow, SecretRows, type SecretRow } from "./SecretRows.ts";
import { deliveries, endpointOrigins, headerValues, sendCounts, signingSecrets } from "./schema.ts";

const RowJson = Schema.toCodecJson(Row);
const encodeRow = Schema.encodeSync(RowJson);
const decodeRow = Schema.decodeUnknownEffect(RowJson);
const toDate = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));

/** Runs each query in the Layer's scope, which owns the pool. */
const runner = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  return <A, E, R>(query: Effect.Effect<A, E, R>) => query.pipe(Scope.provide(scope));
});

/**
 * The model's `DeliveryIndex` on Postgres (`webhooks.deliveries`): each
 * row with the sequence of the last event applied. A change is applied by
 * reading the row, applying it as the model does (`applyChange`) and
 * writing it back only where the sequence is still the one read, again
 * until it holds or a later change is in: a replay changes nothing, and
 * two writers never lose one another's change. A failed query is a
 * defect, as the port has no error.
 */
export const DrizzleDeliveryIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    DeliveryIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const query = <A, QE, QR>(effect: Effect.Effect<A, QE, QR>) => run(effect).pipe(Effect.orDie);
      const columnsOf = (row: Row) => ({
        workspaceId: row.workspaceId,
        endpointId: row.endpointId,
        eventId: row.eventId,
        type: row.type,
        resourceId: row.resourceId,
        status: row.status,
        createdAt: toDate(row.createdAt),
        row: encodeRow(row),
      });
      const apply = (deliveryId: string, seq: number, change: Parameters<typeof applyChange>[1]): Effect.Effect<void> =>
        Effect.gen(function* () {
          const [kept] = yield* query(db.select().from(deliveries).where(eq(deliveries.deliveryId, deliveryId)).limit(1));
          if (kept === undefined || kept.seq >= seq) return;
          const next = applyChange(yield* decodeRow(kept.row).pipe(Effect.orDie), change);
          const written = yield* query(
            db
              .update(deliveries)
              .set({ ...columnsOf(next), seq })
              .where(and(eq(deliveries.deliveryId, deliveryId), eq(deliveries.seq, kept.seq)))
              .returning({ deliveryId: deliveries.deliveryId }),
          );
          if (written.length === 0) yield* apply(deliveryId, seq, change);
        });
      return DeliveryIndex.of({
        create: (row, seq) =>
          query(
            db
              .insert(deliveries)
              .values({ deliveryId: row.deliveryId, ...columnsOf(row), seq })
              .onConflictDoNothing({ target: deliveries.deliveryId }),
          ).pipe(Effect.asVoid),
        apply,
        remove: (deliveryIds) =>
          deliveryIds.length === 0
            ? Effect.void
            : query(db.delete(deliveries).where(inArray(deliveries.deliveryId, [...deliveryIds]))).pipe(Effect.asVoid),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const rows = yield* query(
              db
                .select({ row: deliveries.row })
                .from(deliveries)
                .where(
                  and(
                    eq(deliveries.workspaceId, workspaceId),
                    ...Option.match(filter.endpointId, { onNone: () => [], onSome: (id) => [eq(deliveries.endpointId, id)] }),
                    ...Option.match(filter.type, { onNone: () => [], onSome: (type) => [eq(deliveries.type, type)] }),
                    ...Option.match(filter.status, { onNone: () => [], onSome: (status) => [eq(deliveries.status, status)] }),
                    ...Option.match(filter.resourceId, { onNone: () => [], onSome: (id) => [eq(deliveries.resourceId, id)] }),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${deliveries.createdAt}, ${deliveries.deliveryId}) < (${new Date(end.createdAt).toISOString()}::timestamptz, ${end.id})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(deliveries.createdAt), desc(deliveries.deliveryId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(rows.slice(0, page.take), ({ row }) => decodeRow(row).pipe(Effect.orDie));
            const last = entries.at(-1);
            return { entries, cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null };
          }),
        ofWorkspace: (workspaceId) =>
          query(
            db
              .select({ deliveryId: deliveries.deliveryId, eventId: deliveries.eventId })
              .from(deliveries)
              .where(eq(deliveries.workspaceId, workspaceId)),
          ).pipe(
            Effect.flatMap((rows) =>
              Effect.forEach(rows, (row) =>
                Schema.decodeUnknownEffect(Schema.Struct({ deliveryId: Row.fields.deliveryId, eventId: Row.fields.eventId }))(row).pipe(
                  Effect.orDie,
                ),
              ),
            ),
          ),
      });
    }),
  );

/** The vault's rows on Postgres (`webhooks.signing_secrets`, `webhooks.header_values`, `webhooks.endpoint_origins`). */
export const DrizzleSecretRows = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    SecretRows,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const query = <A, QE, QR>(effect: Effect.Effect<A, QE, QR>) => run(effect).pipe(Effect.orDie);
      const secretOf = (row: typeof signingSecrets.$inferSelect): SecretRow => row;
      const headerOf = (row: typeof headerValues.$inferSelect): HeaderRow => row;
      return SecretRows.of({
        putSecret: (row) =>
          query(
            db
              .insert(signingSecrets)
              .values(row)
              .onConflictDoUpdate({ target: signingSecrets.secretId, set: { sealed: row.sealed, keyId: row.keyId } }),
          ).pipe(Effect.asVoid),
        secret: (secretId) =>
          query(db.select().from(signingSecrets).where(eq(signingSecrets.secretId, secretId)).limit(1)).pipe(
            Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), secretOf)),
          ),
        secretsOf: (endpointId) =>
          query(
            db
              .select()
              .from(signingSecrets)
              .where(eq(signingSecrets.endpointId, endpointId))
              .orderBy(asc(signingSecrets.createdAt), asc(signingSecrets.secretId)),
          ).pipe(Effect.map((rows) => rows.map(secretOf))),
        putHeaders: (rows) =>
          rows.length === 0 ? Effect.void : query(db.insert(headerValues).values([...rows])).pipe(Effect.asVoid),
        headers: (setId) =>
          query(db.select().from(headerValues).where(eq(headerValues.setId, setId)).orderBy(asc(headerValues.position))).pipe(
            Effect.map((rows) => rows.map(headerOf)),
          ),
        currentSet: (endpointId) =>
          Effect.gen(function* () {
            const [newest] = yield* query(
              db
                .select({ setId: headerValues.setId })
                .from(headerValues)
                .where(and(eq(headerValues.endpointId, endpointId), eq(headerValues.recorded, true)))
                .orderBy(sql`${headerValues.version} desc nulls last`, desc(headerValues.createdAt))
                .limit(1),
            );
            if (newest === undefined) return [];
            const rows = yield* query(
              db.select().from(headerValues).where(eq(headerValues.setId, newest.setId)).orderBy(asc(headerValues.position)),
            );
            return rows.map(headerOf);
          }),
        origin: (endpointId) =>
          query(db.select().from(endpointOrigins).where(eq(endpointOrigins.endpointId, endpointId)).limit(1)).pipe(
            Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), (row) => row.origin)),
          ),
        record: (endpointId, keep, version) =>
          Effect.gen(function* () {
            // A kept row takes the newer of its version and this one; one recorded with an unknown version takes this one.
            const versionOf = (column: AnyColumn, recorded: AnyColumn) =>
              version === null
                ? sql`case when ${recorded} then ${column} else null end`
                : sql`greatest(case when ${recorded} then ${column} else null end, ${version})`;
            if (keep.secretIds !== undefined) {
              const kept = [...keep.secretIds];
              if (version !== null) {
                yield* query(
                  db
                    .delete(signingSecrets)
                    .where(
                      and(
                        eq(signingSecrets.endpointId, endpointId),
                        eq(signingSecrets.recorded, true),
                        isNotNull(signingSecrets.version),
                        lt(signingSecrets.version, version),
                        ...(kept.length === 0 ? [] : [notInArray(signingSecrets.secretId, kept)]),
                      ),
                    ),
                );
              }
              if (kept.length > 0) {
                yield* query(
                  db
                    .update(signingSecrets)
                    .set({ recorded: true, version: versionOf(signingSecrets.version, signingSecrets.recorded) })
                    .where(and(eq(signingSecrets.endpointId, endpointId), inArray(signingSecrets.secretId, kept))),
                );
              }
            }
            if (keep.setId !== undefined) {
              const kept = keep.setId;
              if (version !== null) {
                yield* query(
                  db
                    .delete(headerValues)
                    .where(
                      and(
                        eq(headerValues.endpointId, endpointId),
                        eq(headerValues.recorded, true),
                        isNotNull(headerValues.version),
                        lt(headerValues.version, version),
                        ...(kept === null ? [] : [sql`${headerValues.setId} <> ${kept}`]),
                      ),
                    ),
                );
              }
              if (kept !== null) {
                yield* query(
                  db
                    .update(headerValues)
                    .set({ recorded: true, version: versionOf(headerValues.version, headerValues.recorded) })
                    .where(and(eq(headerValues.endpointId, endpointId), eq(headerValues.setId, kept))),
                );
              }
            }
            if (keep.origin !== undefined) {
              yield* query(
                db
                  .insert(endpointOrigins)
                  .values({ endpointId, origin: keep.origin, version })
                  .onConflictDoUpdate({
                    target: endpointOrigins.endpointId,
                    set: { origin: keep.origin, version },
                    setWhere:
                      version === null
                        ? sql`${endpointOrigins.version} is null`
                        : sql`${endpointOrigins.version} is null or ${endpointOrigins.version} <= ${version}`,
                  }),
              );
            }
          }),
        abandon: ({ secretIds, setIds }) =>
          Effect.gen(function* () {
            if (secretIds.length > 0) {
              yield* query(
                db.delete(signingSecrets).where(and(inArray(signingSecrets.secretId, [...secretIds]), eq(signingSecrets.recorded, false))),
              );
            }
            if (setIds.length > 0) {
              yield* query(db.delete(headerValues).where(and(inArray(headerValues.setId, [...setIds]), eq(headerValues.recorded, false))));
            }
          }),
        discard: (endpointId) =>
          Effect.gen(function* () {
            yield* query(db.delete(signingSecrets).where(eq(signingSecrets.endpointId, endpointId)));
            yield* query(db.delete(headerValues).where(eq(headerValues.endpointId, endpointId)));
            yield* query(db.delete(endpointOrigins).where(eq(endpointOrigins.endpointId, endpointId)));
          }),
        sweep: (before) =>
          Effect.gen(function* () {
            yield* query(db.delete(signingSecrets).where(and(eq(signingSecrets.recorded, false), lt(signingSecrets.createdAt, before))));
            yield* query(db.delete(headerValues).where(and(eq(headerValues.recorded, false), lt(headerValues.createdAt, before))));
          }),
      });
    }),
  );

/**
 * The manual-send counts on Postgres (`webhooks.send_counts`): one
 * statement inserts the hour's row, or adds to it only while the sum stays
 * within what is allowed, so every process takes turns on the row and a
 * send is taken whole or not at all. A query that fails is
 * `CountUnavailable`, which refuses the send.
 */
export const DrizzleSendCounts = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    SendCounts,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const query = <A, QE, QR>(effect: Effect.Effect<A, QE, QR>) =>
        run(effect).pipe(Effect.mapError((cause) => new CountUnavailable({ cause })));
      return SendCounts.of({
        take: ({ workspaceId, kind, hour, count, allowed, forgetBefore }) =>
          Effect.gen(function* () {
            if (count > allowed) return false;
            yield* query(db.delete(sendCounts).where(and(eq(sendCounts.workspaceId, workspaceId), lt(sendCounts.hour, forgetBefore))));
            const rows = yield* query(
              db
                .insert(sendCounts)
                .values({ workspaceId, kind, hour, sent: count })
                .onConflictDoUpdate({
                  target: [sendCounts.workspaceId, sendCounts.kind, sendCounts.hour],
                  set: { sent: sql`${sendCounts.sent} + ${count}` },
                  setWhere: sql`${sendCounts.sent} + ${count} <= ${allowed}`,
                })
                .returning({ sent: sendCounts.sent }),
            );
            return rows.length > 0;
          }),
        giveBack: ({ workspaceId, kind, hour, count }) =>
          query(
            db
              .update(sendCounts)
              .set({ sent: sql`greatest(${sendCounts.sent} - ${count}, 0)` })
              .where(
                and(eq(sendCounts.workspaceId, workspaceId), eq(sendCounts.kind, kind), eq(sendCounts.hour, hour)),
              ),
          ).pipe(Effect.asVoid),
      });
    }),
  );
