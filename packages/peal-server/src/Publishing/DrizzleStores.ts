import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, desc, eq, sql } from "drizzle-orm";
import { cursorOf, PostIndex, PostRow } from "peal-domain-publishing/Post/PostIndex";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { ClaimLedger } from "./ClaimLedger.ts";
import { claims, posts } from "./schema.ts";

const decodeRow = Schema.decodeUnknownEffect(PostRow);
const toDate = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));

/** Runs each query in the Layer's scope, which owns the pool; a failed query is a defect. */
const runner = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  return <A, E, R>(query: Effect.Effect<A, E, R>) => query.pipe(Scope.provide(scope), Effect.orDie);
});

/** The PostIndex on Postgres (`publishing.posts`), with Drizzle. */
export const DrizzlePostIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    PostIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return {
        insert: (row) =>
          run(
            db
              .insert(posts)
              .values({
                postId: row.postId,
                workspaceId: row.workspaceId,
                status: row.status,
                result: row.result,
                scheduledAt: row.scheduledAt === null ? null : toDate(row.scheduledAt),
                createdAt: toDate(row.createdAt),
              })
              .onConflictDoNothing({ target: posts.postId }),
          ).pipe(Effect.asVoid),
        update: (postId, change) => {
          const set = {
            ...(change.status === undefined ? {} : { status: change.status }),
            ...(change.result === undefined ? {} : { result: change.result }),
            ...(change.scheduledAt === undefined
              ? {}
              : { scheduledAt: change.scheduledAt === null ? null : toDate(change.scheduledAt) }),
          };
          return Object.keys(set).length === 0
            ? Effect.void
            : run(db.update(posts).set(set).where(eq(posts.postId, postId))).pipe(Effect.asVoid);
        },
        remove: (postId) => run(db.delete(posts).where(eq(posts.postId, postId))).pipe(Effect.asVoid),
        page: (workspaceId, status, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(posts)
                .where(
                  and(
                    eq(posts.workspaceId, workspaceId),
                    ...Option.match(status, { onNone: () => [], onSome: (wanted) => [eq(posts.status, wanted)] }),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${posts.createdAt}, ${posts.postId}) < (${new Date(end.createdAt).toISOString()}::timestamptz, ${end.id})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(posts.createdAt), desc(posts.postId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(rows.slice(0, page.take), (row) =>
              decodeRow({
                ...row,
                scheduledAt: row.scheduledAt === null ? null : DateTime.makeUnsafe(row.scheduledAt),
                createdAt: DateTime.makeUnsafe(row.createdAt),
              }).pipe(Effect.orDie),
            );
            const last = entries.at(-1);
            return { entries, cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null };
          }),
      };
    }),
  );

/** The claims posts hold on their months, on Postgres (`publishing.claims`). */
export const DrizzleClaimLedger = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ClaimLedger,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return {
        get: (claimId) =>
          run(db.select().from(claims).where(eq(claims.claimId, claimId)).limit(1)).pipe(
            Effect.map((rows) => Option.fromUndefinedOr(rows[0])),
          ),
        put: (row) =>
          run(
            db
              .insert(claims)
              .values(row)
              .onConflictDoUpdate({ target: claims.claimId, set: { round: row.round, held: row.held } }),
          ).pipe(Effect.asVoid),
      };
    }),
  );
