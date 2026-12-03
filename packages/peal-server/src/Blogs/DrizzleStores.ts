import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { ArticleIndex, ArticleRow, cursorOf } from "peal-domain-blogs/Article/ArticleIndex";
import { articleFiles, articles, siteFiles } from "./schema.ts";
import { SiteFiles } from "./SiteFiles.ts";

const decodeRow = Schema.decodeUnknownEffect(ArticleRow);
const toDate = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));

/** Runs each query in the Layer's scope, which owns the pool; a failed query is a defect. */
const runner = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  return <A, E, R>(query: Effect.Effect<A, E, R>) => query.pipe(Scope.provide(scope), Effect.orDie);
});

/** The ArticleIndex on Postgres (`blogs.articles`, `blogs.article_files`), with Drizzle. */
export const DrizzleArticleIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ArticleIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return {
        insert: (row) =>
          run(
            db
              .insert(articles)
              .values({
                ...row,
                stagedTitle: null,
                scheduledAt: row.scheduledAt === null ? null : toDate(row.scheduledAt),
                createdAt: toDate(row.createdAt),
              })
              .onConflictDoNothing({ target: articles.articleId }),
          ).pipe(Effect.asVoid),
        update: (articleId, change) => {
          const set = {
            ...(change.title === undefined ? {} : { title: change.title }),
            ...(change.status === undefined ? {} : { status: change.status }),
            ...(change.unpublished === undefined ? {} : { unpublished: change.unpublished }),
            ...(change.scheduledAt === undefined
              ? {}
              : { scheduledAt: change.scheduledAt === null ? null : toDate(change.scheduledAt) }),
          };
          return Object.keys(set).length === 0
            ? Effect.void
            : run(db.update(articles).set(set).where(eq(articles.articleId, articleId))).pipe(
                Effect.asVoid,
              );
        },
        remove: (articleId) =>
          Effect.all([
            run(db.delete(articleFiles).where(eq(articleFiles.articleId, articleId))),
            run(db.delete(articles).where(eq(articles.articleId, articleId))),
          ]).pipe(Effect.asVoid),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(articles)
                .where(
                  and(
                    eq(articles.workspaceId, workspaceId),
                    ...Option.match(filter.status, {
                      onNone: () => [],
                      onSome: (wanted) => [eq(articles.status, wanted)],
                    }),
                    ...Option.match(filter.socialAccountId, {
                      onNone: () => [],
                      onSome: (wanted) => [eq(articles.socialAccountId, wanted)],
                    }),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${articles.createdAt}, ${articles.articleId}) < (${new Date(end.createdAt).toISOString()}::timestamptz, ${end.id})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(articles.createdAt), desc(articles.articleId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(
              rows.slice(0, page.take),
              ({ stagedTitle: _, ...row }) =>
                decodeRow({
                  ...row,
                  scheduledAt:
                    row.scheduledAt === null ? null : DateTime.makeUnsafe(row.scheduledAt),
                  createdAt: DateTime.makeUnsafe(row.createdAt),
                }).pipe(Effect.orDie),
            );
            const last = entries.at(-1);
            return {
              entries,
              cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null,
            };
          }),
        stage: (articleId, title) =>
          run(
            db
              .update(articles)
              .set({ stagedTitle: title })
              .where(eq(articles.articleId, articleId)),
          ).pipe(Effect.asVoid),
        settle: (articleId, taken) =>
          run(
            taken
              ? db
                  .update(articles)
                  .set({ title: sql`${articles.stagedTitle}`, stagedTitle: null })
                  .where(and(eq(articles.articleId, articleId), isNotNull(articles.stagedTitle)))
              : db
                  .update(articles)
                  .set({ stagedTitle: null })
                  .where(eq(articles.articleId, articleId)),
          ).pipe(Effect.asVoid),
        show: (articleId, assetIds) =>
          assetIds.length === 0
            ? Effect.void
            : run(
                db
                  .insert(articleFiles)
                  .values(assetIds.map((assetId) => ({ articleId, assetId })))
                  .onConflictDoNothing(),
              ).pipe(Effect.asVoid),
        hide: (articleId, assetId) =>
          run(
            db
              .delete(articleFiles)
              .where(and(eq(articleFiles.articleId, articleId), eq(articleFiles.assetId, assetId))),
          ).pipe(Effect.asVoid),
        showing: (workspaceId, assetId) =>
          run(
            db
              .select({ articleId: articleFiles.articleId })
              .from(articleFiles)
              .innerJoin(articles, eq(articles.articleId, articleFiles.articleId))
              .where(and(eq(articleFiles.assetId, assetId), eq(articles.workspaceId, workspaceId)))
              .orderBy(articleFiles.articleId),
          ).pipe(Effect.map((rows) => rows.map((row) => ArticleId.make(row.articleId)))),
        ofWorkspace: (workspaceId) =>
          run(
            db
              .select({ articleId: articles.articleId })
              .from(articles)
              .where(eq(articles.workspaceId, workspaceId))
              .orderBy(articles.articleId),
          ).pipe(Effect.map((rows) => rows.map((row) => ArticleId.make(row.articleId)))),
      };
    }),
  );

/** The files each website took, on Postgres (`blogs.site_files`). */
export const DrizzleSiteFiles = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    SiteFiles,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return {
        get: (socialAccountId, assetId) =>
          run(
            db
              .select({ siteMediaId: siteFiles.siteMediaId, url: siteFiles.url })
              .from(siteFiles)
              .where(
                and(eq(siteFiles.socialAccountId, socialAccountId), eq(siteFiles.assetId, assetId)),
              )
              .limit(1),
          ).pipe(Effect.map((rows) => Option.fromUndefinedOr(rows[0]))),
        put: (socialAccountId, assetId, file) =>
          run(
            db
              .insert(siteFiles)
              .values({ socialAccountId, assetId, ...file })
              .onConflictDoNothing(),
          ).pipe(Effect.asVoid),
      };
    }),
  );
