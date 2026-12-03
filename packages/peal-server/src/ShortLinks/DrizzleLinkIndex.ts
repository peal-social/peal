import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, desc, eq, sql } from "drizzle-orm";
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
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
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
                createdAt: new Date(DateTime.toEpochMillis(row.createdAt)),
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
            const counted = sql<number>`COALESCE(SUM(${clicks.clicks}) FILTER (WHERE ${clicks.day} BETWEEN ${from} AND ${to}), 0)::int`;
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
                  clicks: counted,
                })
                .from(links)
                .leftJoin(clicks, eq(clicks.code, links.code))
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
                        sql`(${links.createdAt}, ${links.code}) < (${new Date(end.createdAt).toISOString()}::timestamptz, ${end.code})`,
                      ],
                    }),
                  ),
                )
                .groupBy(links.code)
                .orderBy(desc(links.createdAt), desc(links.code))
                .limit(page.take + 1),
            );
            const entries: Array<ListedLink> = rows.slice(0, page.take).map((row) => ({
              code: ShortCode.make(row.code),
              workspaceId: WorkspaceId.make(row.workspaceId),
              socialAccountId: SocialAccountId.make(row.socialAccountId),
              postId: PostId.make(row.postId),
              targetId: PostTargetId.make(row.targetId),
              part: row.part,
              destination: row.destination,
              createdAt: DateTime.makeUnsafe(row.createdAt),
              disabled: row.disabled,
              clicks: Number(row.clicks),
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
