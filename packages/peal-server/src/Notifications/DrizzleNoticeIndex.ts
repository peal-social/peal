import { and, count, desc, eq, inArray, lte, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { cursorOf, NoticeIndex, type Row } from "peal-domain-notifications/Inbox/NoticeIndex";
import { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { dateAt } from "../Dates.ts";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { inboxes, notices, readers, readMarks } from "./schema.ts";

// A kind as JSON holds, instants as ISO strings, and back.
const KindJson = Schema.toCodecJson(Kind);
const encodeKind = (kind: Kind) => Schema.encodeEffect(KindJson)(kind).pipe(Effect.orDie);
const decodeKind = Schema.decodeUnknownEffect(KindJson);

const dateOf = (at: DateTime.Utc) => DateTime.toDateUtc(at);

/**
 * The NoticeIndex on Postgres (`notifications.notices`, `notifications.readers`,
 * `notifications.inboxes`, and `notifications.read_marks`), with Drizzle. Every
 * write is safe to make twice and reconciles out-of-order flushes between
 * `NoticeLedger` and `ReadLedger`. The pool belongs to this Layer's scope; a
 * failed query is a defect, as the port's signature has no error.
 */
export const DrizzleNoticeIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    NoticeIndex,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);

      const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);
      const lockUsers = (tx: Pick<typeof db, "execute">, sortedUserIds: ReadonlyArray<UserId>) =>
        Effect.forEach(
          sortedUserIds,
          (userId) =>
            tx.execute(
              sql`SELECT pg_advisory_xact_lock(hashtextextended(${`notifications:inbox:${userId}`}, 0))`,
            ),
          { concurrency: 1 },
        );
      const isUnread = and(eq(readers.read, false), eq(notices.resolved, false));
      return NoticeIndex.of({
        issue: (issued) =>
          issued.length === 0
            ? Effect.void
            : Effect.forEach(
                issued,
                (notice) =>
                  encodeKind(notice.kind).pipe(
                    Effect.map((kind) => ({
                      noticeId: notice.noticeId,
                      workspaceId: notice.workspaceId,
                      kind,
                      issuedAt: dateOf(notice.issuedAt),
                    })),
                  ),
                { concurrency: 1 },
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
        // Reconciles against per-user watermarks (forgotten / read_up_to) and pre-addressed read marks.
        address: (noticeId, userIds) =>
          Effect.gen(function* () {
            const uniqueUsers = [...new Set(userIds)].toSorted((a, b) => {
              if (a < b) return -1;
              if (a > b) return 1;
              return 0;
            });
            if (uniqueUsers.length === 0) return;
            yield* run(
              db.transaction((tx) =>
                Effect.gen(function* () {
                  const found = yield* tx
                    .select({ issuedAt: notices.issuedAt })
                    .from(notices)
                    .where(eq(notices.noticeId, noticeId));
                  const notice = found[0];
                  if (notice === undefined) return;
                  yield* lockUsers(tx, uniqueUsers);
                  const states = yield* tx
                    .select({
                      userId: inboxes.userId,
                      readUpTo: inboxes.readUpTo,
                      forgotten: inboxes.forgotten,
                    })
                    .from(inboxes)
                    .where(inArray(inboxes.userId, uniqueUsers));
                  const stateByUser = new Map(states.map((row) => [row.userId, row]));
                  const activeUsers = uniqueUsers.filter(
                    (userId) => stateByUser.get(userId)?.forgotten !== true,
                  );
                  if (activeUsers.length === 0) return;
                  const preReadRows = yield* tx
                    .delete(readMarks)
                    .where(
                      and(eq(readMarks.noticeId, noticeId), inArray(readMarks.userId, activeUsers)),
                    )
                    .returning({ userId: readMarks.userId });
                  const preRead = new Set(preReadRows.map((row) => row.userId));
                  const issuedMs = notice.issuedAt.getTime();
                  yield* tx
                    .insert(readers)
                    .values(
                      activeUsers.map((userId) => {
                        const readUpTo = stateByUser.get(userId)?.readUpTo ?? null;
                        const read =
                          preRead.has(userId) ||
                          (readUpTo !== null && issuedMs <= readUpTo.getTime());
                        return { noticeId, userId, issuedAt: notice.issuedAt, read };
                      }),
                    )
                    .onConflictDoUpdate({
                      target: [readers.noticeId, readers.userId],
                      set: { read: sql`${readers.read} OR excluded.read` },
                    });
                }),
              ),
            );
          }),
        resolve: (noticeId) =>
          run(
            db.update(notices).set({ resolved: true }).where(eq(notices.noticeId, noticeId)),
          ).pipe(Effect.asVoid),
        read: (userId, noticeId) =>
          run(
            db.transaction((tx) =>
              Effect.gen(function* () {
                yield* lockUsers(tx, [userId]);
                const state = yield* tx
                  .select({ forgotten: inboxes.forgotten })
                  .from(inboxes)
                  .where(eq(inboxes.userId, userId));
                if (state[0]?.forgotten === true) return;
                const updated = yield* tx
                  .update(readers)
                  .set({ read: true })
                  .where(and(eq(readers.userId, userId), eq(readers.noticeId, noticeId)))
                  .returning({ noticeId: readers.noticeId });
                if (updated.length === 0) {
                  yield* tx
                    .insert(readMarks)
                    .values({ userId, noticeId })
                    .onConflictDoNothing({ target: [readMarks.userId, readMarks.noticeId] });
                }
              }),
            ),
          ).pipe(Effect.asVoid),
        readAll: (userId, upTo) =>
          run(
            db.transaction((tx) =>
              Effect.gen(function* () {
                yield* lockUsers(tx, [userId]);
                const state = yield* tx
                  .select({ readUpTo: inboxes.readUpTo, forgotten: inboxes.forgotten })
                  .from(inboxes)
                  .where(eq(inboxes.userId, userId));
                const existing = state[0];
                if (existing?.forgotten === true) return;
                const upToDate = dateOf(upTo);
                const effective =
                  existing?.readUpTo != null && existing.readUpTo.getTime() > upToDate.getTime()
                    ? existing.readUpTo
                    : upToDate;
                yield* tx
                  .insert(inboxes)
                  .values({ userId, readUpTo: effective, forgotten: false })
                  .onConflictDoUpdate({
                    target: inboxes.userId,
                    set: { readUpTo: effective },
                  });
                yield* tx
                  .update(readers)
                  .set({ read: true })
                  .where(
                    and(
                      eq(readers.userId, userId),
                      eq(readers.read, false),
                      lte(readers.issuedAt, effective),
                    ),
                  );
              }),
            ),
          ).pipe(Effect.asVoid),
        forget: (userId) =>
          run(
            db.transaction((tx) =>
              Effect.gen(function* () {
                yield* lockUsers(tx, [userId]);
                yield* tx
                  .insert(inboxes)
                  .values({ userId, readUpTo: null, forgotten: true })
                  .onConflictDoUpdate({
                    target: inboxes.userId,
                    set: { readUpTo: null, forgotten: true },
                  });
                yield* tx.delete(readers).where(eq(readers.userId, userId));
                yield* tx.delete(readMarks).where(eq(readMarks.userId, userId));
              }),
            ),
          ).pipe(Effect.asVoid),
        remove: (noticeId) =>
          Effect.all(
            [
              run(db.delete(readers).where(eq(readers.noticeId, noticeId))),
              run(db.delete(readMarks).where(eq(readMarks.noticeId, noticeId))),
              run(db.delete(notices).where(eq(notices.noticeId, noticeId))),
            ],
            { concurrency: 1 },
          ).pipe(Effect.asVoid),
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
            const entries = yield* Effect.forEach(
              rows.slice(0, page.take),
              (row) =>
                Effect.map(decodeKind(row.kind).pipe(Effect.orDie), (kind): Row => ({
                  noticeId: NoticeId.make(row.noticeId),
                  workspaceId: WorkspaceId.make(row.workspaceId),
                  kind,
                  issuedAt: DateTime.makeUnsafe(row.issuedAt),
                  read: row.read || row.resolved,
                })),
              { concurrency: 1 },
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
