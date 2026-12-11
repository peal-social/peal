import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { AssetIndex, AssetRow, cursorOf } from "peal-domain-media/Asset/AssetIndex";
import { formats } from "peal-domain-media/Asset/Format";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { assets } from "./schema.ts";

const decodeRow = Schema.decodeUnknownEffect(AssetRow);
const decodeStatus = Schema.decodeUnknownEffect(
  Schema.Struct({ assetId: AssetRow.fields.assetId, status: AssetRow.fields.status }),
);

/**
 * The AssetIndex on Postgres (`media.assets`), with Drizzle. The pool
 * belongs to this Layer's scope; a failed query is a defect, as the port's
 * signature has no error.
 */
export const DrizzleAssetIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    AssetIndex,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);
      const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);
      return {
        insert: (row) =>
          run(
            db
              .insert(assets)
              .values({
                assetId: row.assetId,
                workspaceId: row.workspaceId,
                contentType: row.contentType,
                byteSize: row.byteSize,
                status: row.status,
                aiGenerated: row.aiGenerated,
                createdAt: DateTime.toDateUtc(row.createdAt),
                fileName:
                  row.fileName === undefined || row.fileName === null
                    ? null
                    : row.fileName.toLocaleLowerCase("en"),
              })
              .onConflictDoNothing({ target: assets.assetId }),
          ).pipe(Effect.asVoid),
        setStatus: (assetId, status) =>
          run(db.update(assets).set({ status }).where(eq(assets.assetId, assetId))).pipe(
            Effect.asVoid,
          ),
        setAiGenerated: (assetId, aiGenerated) =>
          run(db.update(assets).set({ aiGenerated }).where(eq(assets.assetId, assetId))).pipe(
            Effect.asVoid,
          ),
        remove: (assetId) =>
          run(db.delete(assets).where(eq(assets.assetId, assetId))).pipe(Effect.asVoid),
        bytes: (workspaces) =>
          workspaces.length === 0
            ? Effect.succeed(0)
            : run(
                db
                  .select({ bytes: sql<string>`COALESCE(SUM(${assets.byteSize}), 0)` })
                  .from(assets)
                  .where(
                    and(
                      inArray(assets.workspaceId, [...workspaces]),
                      ne(assets.status, "rejected"),
                    ),
                  ),
              ).pipe(Effect.map((rows) => Number(rows[0]?.bytes ?? 0))),
        statuses: (assetIds) =>
          assetIds.length === 0
            ? Effect.succeed(new Map())
            : run(
                db
                  .select({ assetId: assets.assetId, status: assets.status })
                  .from(assets)
                  .where(inArray(assets.assetId, [...assetIds])),
              ).pipe(
                Effect.flatMap((rows) =>
                  Effect.forEach(
                    rows,
                    (row) =>
                      decodeStatus(row).pipe(
                        Effect.map((known) => [known.assetId, known.status] as const),
                        Effect.orDie,
                      ),
                    { concurrency: 1 },
                  ),
                ),
                Effect.map((pairs) => new Map(pairs)),
              ),
        page: (workspaceId, status, page, search = {}) =>
          Effect.gen(function* () {
            const kindTypes = Object.entries(formats).flatMap(([type, format]) =>
              format.kind === search.kind ? [type] : [],
            );
            const rows = yield* run(
              db
                .select({
                  assetId: assets.assetId,
                  workspaceId: assets.workspaceId,
                  contentType: assets.contentType,
                  byteSize: assets.byteSize,
                  status: assets.status,
                  aiGenerated: assets.aiGenerated,
                  createdAt: assets.createdAt,
                })
                .from(assets)
                .where(
                  and(
                    eq(assets.workspaceId, workspaceId),
                    ...Option.match(status, {
                      onNone: () => [],
                      onSome: (wanted) => [eq(assets.status, wanted)],
                    }),
                    ...(search.kind === undefined ? [] : [inArray(assets.contentType, kindTypes)]),
                    ...(search.name === undefined
                      ? []
                      : [
                          sql`strpos(${assets.fileName}, ${search.name.toLocaleLowerCase("en")}) > 0`,
                        ]),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${assets.createdAt}, ${assets.assetId}) < (${DateTime.formatIso(DateTime.makeUnsafe(end.createdAt))}::timestamptz, ${end.id})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(assets.createdAt), desc(assets.assetId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(
              rows.slice(0, page.take),
              (row) =>
                decodeRow({ ...row, createdAt: DateTime.makeUnsafe(row.createdAt) }).pipe(
                  Effect.orDie,
                ),
              { concurrency: 1 },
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
