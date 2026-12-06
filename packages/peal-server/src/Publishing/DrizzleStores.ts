import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import * as Postgres from "@alchemy.run/sql/Postgres";
import {
  and,
  arrayOverlaps,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  type SQL,
  sql,
} from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  cursorOf,
  type PageEnd,
  type PostFilter,
  PostIndex,
  PostRow,
} from "peal-domain-publishing/Post/PostIndex";
import { ClaimLedger } from "./ClaimLedger.ts";
import { claims, posts } from "./schema.ts";

const decodeRow = Schema.decodeUnknownEffect(PostRow);
const toDate = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));

/** A stored row as the index answers it: never its targets, which only `dropTarget` reads. */
const rowOf = (row: typeof posts.$inferSelect) =>
  decodeRow({
    postId: row.postId,
    workspaceId: row.workspaceId,
    status: row.status,
    result: row.result,
    scheduledAt: row.scheduledAt === null ? null : DateTime.makeUnsafe(row.scheduledAt),
    createdAt: DateTime.makeUnsafe(row.createdAt),
    socialAccountIds: row.socialAccountIds,
    tagIds: row.tagIds,
    queueId: row.queueId,
  }).pipe(Effect.orDie);

/** What a filter asks of the table: each condition it gives. */
const conditionsOf = (filter: PostFilter): ReadonlyArray<SQL> => {
  const sort = filter.sort ?? "createdDesc";
  const byTime = sort === "scheduledAsc" || sort === "scheduledDesc";
  const list = <A extends string>(
    ids: ReadonlyArray<A> | undefined,
    column: typeof posts.socialAccountIds,
  ) =>
    ids === undefined ? [] : ids.length === 0 ? [sql`false`] : [arrayOverlaps(column, [...ids])];
  return [
    ...(filter.status === undefined ? [] : [eq(posts.status, filter.status)]),
    ...(filter.result === undefined ? [] : [eq(posts.result, filter.result)]),
    ...list(filter.socialAccountIds, posts.socialAccountIds),
    ...list(filter.tagIds, posts.tagIds),
    ...(filter.queueIds === undefined
      ? []
      : filter.queueIds.length === 0
        ? [sql`false`]
        : [inArray(posts.queueId, [...filter.queueIds])]),
    ...(byTime || filter.from !== undefined || filter.before !== undefined
      ? [isNotNull(posts.scheduledAt)]
      : []),
    ...(filter.from === undefined ? [] : [gte(posts.scheduledAt, toDate(filter.from))]),
    ...(filter.before === undefined ? [] : [lt(posts.scheduledAt, toDate(filter.before))]),
  ];
};

/** Where the next page starts in its order: after (or before) the last post's instant, then its id. */
const afterEnd = (end: PageEnd): SQL => {
  const column =
    end.sort === "scheduledAsc" || end.sort === "scheduledDesc"
      ? posts.scheduledAt
      : posts.createdAt;
  const at = new Date(end.at).toISOString();
  return end.sort === "createdAsc" || end.sort === "scheduledAsc"
    ? sql`(${column}, ${posts.postId}) > (${at}::timestamptz, ${end.id})`
    : sql`(${column}, ${posts.postId}) < (${at}::timestamptz, ${end.id})`;
};

const orderOf = (sort: NonNullable<PostFilter["sort"]>) => {
  switch (sort) {
    case "createdDesc":
      return [desc(posts.createdAt), desc(posts.postId)];
    case "createdAsc":
      return [asc(posts.createdAt), asc(posts.postId)];
    case "scheduledDesc":
      return [desc(posts.scheduledAt), desc(posts.postId)];
    case "scheduledAsc":
      return [asc(posts.scheduledAt), asc(posts.postId)];
  }
};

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
        insert: (row, targets) =>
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
                targets: targets.map(({ targetId, socialAccountId }) => ({
                  targetId,
                  socialAccountId,
                })),
                socialAccountIds: targets.map((target) => target.socialAccountId),
                tagIds: [...row.tagIds],
                queueId: row.queueId,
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
            ...(change.tagIds === undefined ? {} : { tagIds: [...change.tagIds] }),
            ...(change.queueId === undefined ? {} : { queueId: change.queueId }),
            ...(change.targets === undefined
              ? {}
              : {
                  targets: change.targets.map(({ targetId, socialAccountId }) => ({
                    targetId,
                    socialAccountId,
                  })),
                  socialAccountIds: change.targets.map((target) => target.socialAccountId),
                }),
          };
          return Object.keys(set).length === 0
            ? Effect.void
            : run(db.update(posts).set(set).where(eq(posts.postId, postId))).pipe(Effect.asVoid);
        },
        // One statement: the targets left, and their social accounts, from what the row holds.
        dropTarget: (postId, targetId) =>
          run(
            db
              .update(posts)
              .set({
                targets: sql`(select coalesce(jsonb_agg(t), '[]'::jsonb) from jsonb_array_elements(${posts.targets}) t where t->>'targetId' <> ${targetId})`,
                socialAccountIds: sql`array(select t->>'socialAccountId' from jsonb_array_elements(${posts.targets}) t where t->>'targetId' <> ${targetId})`,
              })
              .where(eq(posts.postId, postId)),
          ).pipe(Effect.asVoid),
        remove: (postId) =>
          run(db.delete(posts).where(eq(posts.postId, postId))).pipe(Effect.asVoid),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const sort = filter.sort ?? "createdDesc";
            const rows = yield* run(
              db
                .select()
                .from(posts)
                .where(
                  and(
                    eq(posts.workspaceId, workspaceId),
                    ...conditionsOf(filter),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [afterEnd(end)],
                    }),
                  ),
                )
                .orderBy(...orderOf(sort))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(rows.slice(0, page.take), rowOf);
            const last = entries.at(-1);
            return {
              entries,
              cursor: rows.length > page.take && last !== undefined ? cursorOf(last, sort) : null,
            };
          }),
        waiting: (range, take) =>
          Effect.gen(function* () {
            const within = and(
              eq(posts.status, "scheduled"),
              lt(posts.scheduledAt, toDate(range.to)),
              ...Option.match(range.from, {
                onNone: () => [],
                onSome: (from) => [gte(posts.scheduledAt, toDate(from))],
              }),
            );
            const [counted] = yield* run(db.select({ total: count() }).from(posts).where(within));
            const rows = yield* run(
              db
                .select()
                .from(posts)
                .where(within)
                .orderBy(asc(posts.scheduledAt), asc(posts.postId))
                .limit(take),
            );
            const entries = yield* Effect.forEach(rows, rowOf);
            return { total: counted?.total ?? 0, entries };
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
      const scope = yield* Effect.scope;
      // A small pool of its own for per-claim advisory locks, held across a claim/decision/rollback
      // or fenced release so concurrent callers on the same (post, month) take turns.
      const locks = yield* Postgres.Postgres({ url, maxConnections: 4 });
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
              .onConflictDoUpdate({
                target: claims.claimId,
                set: { round: row.round, held: row.held },
              }),
          ).pipe(Effect.asVoid),
        markHeld: (claimId, round) =>
          run(
            db
              .insert(claims)
              .values({ claimId, round, held: true })
              .onConflictDoUpdate({
                target: claims.claimId,
                set: { round, held: true },
                setWhere: sql`${claims.held} = false and ${claims.round} < ${round}`,
              })
              .returning({ round: claims.round }),
          ).pipe(Effect.map((rows) => rows.length > 0)),
        markReleased: (claimId, expectedRound) =>
          run(
            db
              .update(claims)
              .set({ held: false })
              .where(
                and(
                  eq(claims.claimId, claimId),
                  eq(claims.round, expectedRound),
                  eq(claims.held, true),
                ),
              )
              .returning({ round: claims.round }),
          ).pipe(Effect.map((rows) => rows.length > 0)),
        exclusive: <A, E2>(claimId: string, effect: Effect.Effect<A, E2>) =>
          locks
            .withTransaction(
              locks`SELECT pg_advisory_xact_lock(hashtextextended(${`peal/post-claim/${claimId}`}, 0))`.pipe(
                Effect.orDie,
                Effect.andThen(Effect.result(effect)),
              ),
            )
            .pipe(
              Scope.provide(scope),
              Effect.orDie,
              Effect.flatMap((result) =>
                result._tag === "Success"
                  ? Effect.succeed(result.success)
                  : Effect.fail(result.failure),
              ),
            ),
      };
    }),
  );
