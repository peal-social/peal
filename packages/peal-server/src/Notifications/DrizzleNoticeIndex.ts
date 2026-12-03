import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, count, desc, eq, lte, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { cursorOf, NoticeIndex, type Row } from "peal-domain-notifications/Inbox/NoticeIndex";
import { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { dateAt } from "../Dates.ts";
import { notices, readers } from "./schema.ts";

// A kind as JSON holds, instants as ISO strings, and back.
const KindJson = Schema.toCodecJson(Kind);
const encodeKind = (kind: Kind) => Schema.encodeEffect(KindJson)(kind).pipe(Effect.orDie);
const decodeKind = Schema.decodeUnknownEffect(KindJson);

const dateOf = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));

/**
 * The NoticeIndex on Postgres (`notifications.notices` and
 * `notifications.readers`), with Drizzle. Every write is safe to make
 * twice. The pool belongs to this Layer's scope; a failed query is a
 * defect, as the port's signature has no error.
 */
export const DrizzleNoticeIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    NoticeIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
      const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);
      const isUnread = and(eq(readers.read, false), eq(notices.resolved, false));
      return NoticeIndex.of({
        issue: (issued) =>
          issued.length === 0
            ? Effect.void
            : Effect.forEach(issued, (notice) =>
                encodeKind(notice.kind).pipe(
                  Effect.map((kind) => ({
                    noticeId: notice.noticeId,
                    workspaceId: notice.workspaceId,
                    kind,
                    issuedAt: dateOf(notice.issuedAt),
                  })),
                ),
              ).pipe(
                Effect.flatMap((rows) =>
                  run(
                    db
                      .insert(notices)
                      .values(rows)
                      .onConflictDoNothing({ target: notices.noticeId }),
                  ),
                ),
                Effect.asVoid,
              ),
        // The notice's time, copied from its row: a notice no longer kept gets no readers.
        address: (noticeId, userIds) =>
          Effect.gen(function* () {
            if (userIds.length === 0) return;
            const found = yield* run(
              db
                .select({ issuedAt: notices.issuedAt })
                .from(notices)
                .where(eq(notices.noticeId, noticeId)),
            );
            const notice = found[0];
            if (notice === undefined) return;
            yield* run(
              db
                .insert(readers)
                .values(userIds.map((userId) => ({ noticeId, userId, issuedAt: notice.issuedAt })))
                .onConflictDoNothing({ target: [readers.noticeId, readers.userId] }),
            );
          }),
        resolve: (noticeId) =>
          run(
            db.update(notices).set({ resolved: true }).where(eq(notices.noticeId, noticeId)),
          ).pipe(Effect.asVoid),
        read: (userId, noticeId) =>
          run(
            db
              .update(readers)
              .set({ read: true })
              .where(and(eq(readers.userId, userId), eq(readers.noticeId, noticeId))),
          ).pipe(Effect.asVoid),
        readAll: (userId, upTo) =>
          run(
            db
              .update(readers)
              .set({ read: true })
              .where(and(eq(readers.userId, userId), lte(readers.issuedAt, dateOf(upTo)))),
          ).pipe(Effect.asVoid),
        forget: (userId) =>
          run(db.delete(readers).where(eq(readers.userId, userId))).pipe(Effect.asVoid),
        remove: (noticeId) =>
          Effect.all([
            run(db.delete(readers).where(eq(readers.noticeId, noticeId))),
            run(db.delete(notices).where(eq(notices.noticeId, noticeId))),
          ]).pipe(Effect.asVoid),
        page: (userId, unreadOnly, page) =>
          Effect.gen(function* () {
            const end = page.after;
            const rows = yield* run(
              db
                .select({
                  noticeId: notices.noticeId,
                  workspaceId: notices.workspaceId,
                  kind: notices.kind,
                  issuedAt: readers.issuedAt,
                  read: readers.read,
                  resolved: notices.resolved,
                })
                .from(readers)
                .innerJoin(notices, eq(notices.noticeId, readers.noticeId))
                .where(
                  and(
                    eq(readers.userId, userId),
                    ...(unreadOnly ? [isUnread] : []),
                    ...(end === undefined
                      ? []
                      : [
                          sql`(${readers.issuedAt}, ${readers.noticeId}) < (${dateAt(end.issuedAt).toISOString()}::timestamptz, ${end.noticeId})`,
                        ]),
                  ),
                )
                .orderBy(desc(readers.issuedAt), desc(readers.noticeId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(rows.slice(0, page.take), (row) =>
              Effect.map(decodeKind(row.kind).pipe(Effect.orDie), (kind): Row => ({
                noticeId: NoticeId.make(row.noticeId),
                workspaceId: WorkspaceId.make(row.workspaceId),
                kind,
                issuedAt: DateTime.makeUnsafe(row.issuedAt),
                read: row.read || row.resolved,
              })),
            );
            const last = entries.at(-1);
            return {
              entries,
              cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null,
            };
          }),
        unread: (userId) =>
          run(
            db
              .select({ unread: count() })
              .from(readers)
              .innerJoin(notices, eq(notices.noticeId, readers.noticeId))
              .where(and(eq(readers.userId, userId), isUnread)),
          ).pipe(Effect.map((rows) => rows[0]?.unread ?? 0)),
        ofWorkspace: (workspaceId) =>
          run(
            db
              .select({ noticeId: notices.noticeId })
              .from(notices)
              .where(eq(notices.workspaceId, workspaceId)),
          ).pipe(Effect.map((rows) => rows.map((row) => NoticeId.make(row.noticeId)))),
      });
    }),
  );
