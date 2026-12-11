import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cursorOf, LinkIndex, type ListedLink } from "peal-domain-short-links/Clicks/LinkIndex";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { clicks, higherClicks, links } from "./schema.ts";

/**
 * The LinkIndex on Postgres, with Drizzle. The pool belongs to this Layer's
 * scope: every query runs in it, so a long-lived process opens one pool and
 * closes it with the Layer. A failed query is a defect, as the port's
 * signature has no error: the projection retries its batch, and a query
 * answers 500.
 */
export const DrizzleLinkIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    LinkIndex,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);
      const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);

      return {
        putLink: (row) =>
          run(
            db
              .insert(links)
              .values({
                code: row.code,
                workspaceId: row.workspaceId,
                socialAccountId: row.socialAccountId,
                postId: row.postId,
                targetId: row.targetId,
                part: row.part,
                destination: row.destination,
                createdAt: DateTime.toDateUtc(row.createdAt),
                disabled: row.disabled,
              })
              .onConflictDoNothing({ target: links.code }),
          ).pipe(Effect.asVoid),
        setDisabled: (code, disabled) =>
          run(db.update(links).set({ disabled }).where(eq(links.code, code))).pipe(Effect.asVoid),
        putDay: (code, day, count) =>
          run(
            db
              .insert(clicks)
              .values({ code, day, clicks: count })
              .onConflictDoUpdate({
                target: [clicks.code, clicks.day],
                set: { clicks: higherClicks },
              }),
          ).pipe(Effect.asVoid),
        list: (workspaceId, filter, range, page) =>
          Effect.gen(function* () {
            const from = calendarDayOf(range.from);
            const to = calendarDayOf(range.to);
            // Page links first so Postgres stops after `take + 1` rows on `links_workspace_*`
            // instead of joining and grouping clicks across the entire workspace before LIMIT.
            const rows = yield* run(
              db
                .select({
                  code: links.code,
                  workspaceId: links.workspaceId,
                  socialAccountId: links.socialAccountId,
                  postId: links.postId,
                  targetId: links.targetId,
                  part: links.part,
                  destination: links.destination,
                  createdAt: links.createdAt,
                  disabled: links.disabled,
                })
                .from(links)
                .where(
                  and(
                    eq(links.workspaceId, workspaceId),
                    ...Option.match(filter.socialAccountId, {
                      onNone: () => [],
                      onSome: (id) => [eq(links.socialAccountId, id)],
                    }),
                    ...Option.match(filter.postId, {
                      onNone: () => [],
                      onSome: (id) => [eq(links.postId, id)],
                    }),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${links.createdAt}, ${links.code}) < (${DateTime.formatIso(DateTime.makeUnsafe(end.createdAt))}::timestamptz, ${end.code})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(links.createdAt), desc(links.code))
                .limit(page.take + 1),
            );
            const pageRows = rows.slice(0, page.take);
            const codes = pageRows.map((row) => row.code);
            const clickTotals = new Map<string, number>();
            if (codes.length > 0) {
              const totals = yield* run(
                db
                  .select({
                    code: clicks.code,
                    clicks: sql<number>`COALESCE(SUM(${clicks.clicks}), 0)::int`,
                  })
                  .from(clicks)
                  .where(
                    and(inArray(clicks.code, codes), gte(clicks.day, from), lte(clicks.day, to)),
                  )
                  .groupBy(clicks.code),
              );
              for (const row of totals) clickTotals.set(row.code, Number(row.clicks));
            }
            const entries: Array<ListedLink> = pageRows.map((row) => ({
              code: ShortCode.make(row.code),
              workspaceId: WorkspaceId.make(row.workspaceId),
              socialAccountId: SocialAccountId.make(row.socialAccountId),
              postId: PostId.make(row.postId),
              targetId: PostTargetId.make(row.targetId),
              part: row.part,
              destination: row.destination,
              createdAt: DateTime.makeUnsafe(row.createdAt),
              disabled: row.disabled,
              clicks: clickTotals.get(row.code) ?? 0,
            }));
            const last = entries.at(-1);
            return {
              entries,
              cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null,
            };
          }),
      };
    }),
  );
