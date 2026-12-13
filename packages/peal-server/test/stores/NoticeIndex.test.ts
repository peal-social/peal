import * as SQL from "@alchemy.run/sql/Postgres";
import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SqlSchema } from "effect/sql";
import {
  type Issue,
  MemoryNoticeIndex,
  NoticeIndex,
  parseCursor,
} from "peal-domain-notifications/Inbox/NoticeIndex";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleNoticeIndex } from "../../src/Notifications/DrizzleNoticeIndex.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite, run against every implementation of the port. Synthetic ids only.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<NoticeIndex>, boolean]> = [
  ["memory", MemoryNoticeIndex, true],
  ["drizzle", DrizzleNoticeIndex(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const approval = (postId: string): Kind => ({
  _tag: "PostApprovalRequested",
  postId: PostId.make(postId),
  scheduledAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
});

const noticeOf = (
  workspaceId: WorkspaceId,
  at: string,
  kind: Kind = approval(`post-${unique()}`),
): Issue => ({
  noticeId: NoticeId.make(`test:notice:${unique()}`),
  workspaceId,
  kind,
  issuedAt: DateTime.makeUnsafe(at),
});
const first = (take: number) => ({ after: undefined, take });

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `NoticeIndex: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect(
          "keeps a notice once, tells it to its readers, and gives its kind back as it was",
          () =>
            Effect.gen(function* () {
              const index = yield* NoticeIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const [ana, bo] = [UserId.make(`user-${unique()}`), UserId.make(`user-${unique()}`)];
              const notice = noticeOf(ws, "2026-11-30T09:00:00.123Z");
              yield* index.issue([notice]);
              yield* index.issue([{ ...notice, workspaceId: WorkspaceId.make("ws-other") }]);
              yield* index.address(notice.noticeId, [ana]);
              yield* index.address(notice.noticeId, [ana, bo]);
              const page = yield* index.page(ana, false, first(10));
              assert.deepStrictEqual(page.entries, [
                {
                  noticeId: notice.noticeId,
                  workspaceId: ws,
                  kind: notice.kind,
                  issuedAt: notice.issuedAt,
                  read: false,
                },
              ]);
              const boUnread = yield* index.unread(bo);
              assert.strictEqual(boUnread, 1);
              const workspaceNotices = yield* index.ofWorkspace(ws);
              assert.deepStrictEqual(workspaceNotices, [notice.noticeId]);
            }),
        );

        it.effect("gives a notice no longer kept no readers", () =>
          Effect.gen(function* () {
            const index = yield* NoticeIndex;
            const ana = UserId.make(`user-${unique()}`);
            yield* index.address(NoticeId.make(`test:gone:${unique()}`), [ana]);
            const unread = yield* index.unread(ana);
            assert.strictEqual(unread, 0);
          }),
        );

        it.effect(
          "reads one, reads all up to a time, and reads as read a notice someone resolved",
          () =>
            Effect.gen(function* () {
              const index = yield* NoticeIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const ana = UserId.make(`user-${unique()}`);
              const [a, b, c, d] = [
                noticeOf(ws, "2026-11-30T09:00:00Z"),
                noticeOf(ws, "2026-11-30T10:00:00Z"),
                noticeOf(ws, "2026-11-30T11:00:00Z"),
                noticeOf(ws, "2026-11-30T12:00:00Z"),
              ];
              yield* index.issue([a, b, c, d]);
              for (const notice of [a, b, c, d]) yield* index.address(notice.noticeId, [ana]);
              yield* index.read(ana, d.noticeId);
              yield* index.readAll(ana, b.issuedAt);
              yield* index.resolve(c.noticeId);
              const unread = yield* index.unread(ana);
              assert.strictEqual(unread, 0);
              const all = yield* index.page(ana, false, first(10));
              assert.deepStrictEqual(
                all.entries.map((row) => row.read),
                [true, true, true, true],
              );
              assert.deepStrictEqual((yield* index.page(ana, true, first(10))).entries, []);
            }),
        );

        it.effect(
          "lists a person's notices only, newest first, unread ones if asked, and pages by cursor",
          () =>
            Effect.gen(function* () {
              const index = yield* NoticeIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const [ana, bo] = [UserId.make(`user-${unique()}`), UserId.make(`user-${unique()}`)];
              const old = noticeOf(ws, "2026-11-28T09:00:00Z");
              const mid = noticeOf(ws, "2026-11-29T09:00:00Z");
              const recent = noticeOf(ws, "2026-11-30T09:00:00Z");
              const others = noticeOf(ws, "2026-12-01T09:00:00Z");
              yield* index.issue([old, mid, recent, others]);
              for (const notice of [old, mid, recent]) yield* index.address(notice.noticeId, [ana]);
              yield* index.address(others.noticeId, [bo]);
              yield* index.read(ana, mid.noticeId);
              const one = yield* index.page(ana, false, first(2));
              assert.deepStrictEqual(
                one.entries.map((row) => row.noticeId),
                [recent.noticeId, mid.noticeId],
              );
              assert.isNotNull(one.cursor);
              const two = yield* index.page(ana, false, {
                after: parseCursor(one.cursor ?? ""),
                take: 2,
              });
              assert.deepStrictEqual(
                two.entries.map((row) => row.noticeId),
                [old.noticeId],
              );
              assert.isNull(two.cursor);
              const unread = yield* index.page(ana, true, first(10));
              assert.deepStrictEqual(
                unread.entries.map((row) => row.noticeId),
                [recent.noticeId, old.noticeId],
              );
            }),
        );

        it.effect("forgets a person's rows, and removes a notice with its readers' rows", () =>
          Effect.gen(function* () {
            const index = yield* NoticeIndex;
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const [ana, bo] = [UserId.make(`user-${unique()}`), UserId.make(`user-${unique()}`)];
            const [a, b] = [
              noticeOf(ws, "2026-11-30T09:00:00Z"),
              noticeOf(ws, "2026-11-30T10:00:00Z"),
            ];
            yield* index.issue([a, b]);
            yield* index.address(a.noticeId, [ana, bo]);
            yield* index.address(b.noticeId, [ana, bo]);
            yield* index.forget(ana);
            const anaUnread = yield* index.unread(ana);
            assert.strictEqual(anaUnread, 0);
            const boUnread = yield* index.unread(bo);
            assert.strictEqual(boUnread, 2);
            yield* index.remove(a.noticeId);
            assert.deepStrictEqual(
              (yield* index.page(bo, false, first(10))).entries.map((row) => row.noticeId),
              [b.noticeId],
            );
            const workspaceNotices = yield* index.ofWorkspace(ws);
            assert.deepStrictEqual(workspaceNotices, [b.noticeId]);
          }),
        );

        it.effect(
          "marks notices issued up to readAll as read even when readAll flushes before address",
          () =>
            Effect.gen(function* () {
              const index = yield* NoticeIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const ana = UserId.make(`user-${unique()}`);
              const before = noticeOf(ws, "2026-11-30T09:00:00Z");
              const atMark = noticeOf(ws, "2026-11-30T10:00:00Z");
              const after = noticeOf(ws, "2026-11-30T11:00:00Z");
              // ReadLedger flushes AllRead before NoticeLedger flushes NoticeIssued / NoticeAddressed.
              yield* index.readAll(ana, atMark.issuedAt);
              // Replaying an older AllRead watermark does not regress readUpTo.
              yield* index.readAll(ana, before.issuedAt);
              yield* index.issue([before, atMark, after]);
              yield* index.address(before.noticeId, [ana]);
              yield* index.address(atMark.noticeId, [ana]);
              yield* index.address(after.noticeId, [ana]);
              const unreadBeforeReplay = yield* index.unread(ana);
              assert.strictEqual(unreadBeforeReplay, 1);
              const all = yield* index.page(ana, false, first(10));
              assert.deepStrictEqual(
                all.entries.map((row) => [row.noticeId, row.read]),
                [
                  [after.noticeId, false],
                  [atMark.noticeId, true],
                  [before.noticeId, true],
                ],
              );
              // Replaying address does not revert read rows back to unread.
              yield* index.address(atMark.noticeId, [ana]);
              const unreadAfterReplay = yield* index.unread(ana);
              assert.strictEqual(unreadAfterReplay, 1);
            }),
        );

        it.effect(
          "marks a notice read even when NoticeRead flushes before NoticeIssued and NoticeAddressed",
          () =>
            Effect.gen(function* () {
              const index = yield* NoticeIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const ana = UserId.make(`user-${unique()}`);
              const firstNotice = noticeOf(ws, "2026-11-30T09:00:00Z");
              const secondNotice = noticeOf(ws, "2026-11-30T10:00:00Z");
              // Case 1: NoticeRead flushes before both NoticeIssued and NoticeAddressed.
              yield* index.read(ana, firstNotice.noticeId);
              yield* index.issue([firstNotice]);
              yield* index.address(firstNotice.noticeId, [ana]);
              // Case 2: NoticeIssued flushed, NoticeRead flushes before NoticeAddressed.
              yield* index.issue([secondNotice]);
              yield* index.read(ana, secondNotice.noticeId);
              yield* index.address(secondNotice.noticeId, [ana]);
              const unreadBeforeReplay = yield* index.unread(ana);
              assert.strictEqual(unreadBeforeReplay, 0);
              const all = yield* index.page(ana, false, first(10));
              assert.deepStrictEqual(
                all.entries.map((row) => [row.noticeId, row.read]),
                [
                  [secondNotice.noticeId, true],
                  [firstNotice.noticeId, true],
                ],
              );
              // Replaying address keeps both rows read.
              yield* index.address(firstNotice.noticeId, [ana]);
              yield* index.address(secondNotice.noticeId, [ana]);
              const unreadAfterReplay = yield* index.unread(ana);
              assert.strictEqual(unreadAfterReplay, 0);
            }),
        );

        it.effect(
          "leaves no reader rows for a forgotten person when PersonForgotten flushes before NoticeAddressed",
          () =>
            Effect.gen(function* () {
              const index = yield* NoticeIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const [ana, bo] = [UserId.make(`user-${unique()}`), UserId.make(`user-${unique()}`)];
              const notice = noticeOf(ws, "2026-11-30T09:00:00Z");
              // ReadLedger flushes NoticeRead then PersonForgotten before NoticeLedger flushes NoticeAddressed.
              yield* index.read(ana, notice.noticeId);
              yield* index.forget(ana);
              yield* index.issue([notice]);
              yield* index.address(notice.noticeId, [ana, bo]);
              const anaUnread = yield* index.unread(ana);
              assert.strictEqual(anaUnread, 0);
              assert.deepStrictEqual((yield* index.page(ana, false, first(10))).entries, []);
              const boUnread = yield* index.unread(bo);
              assert.strictEqual(boUnread, 1);
              assert.deepStrictEqual(
                (yield* index.page(bo, false, first(10))).entries.map((row) => row.noticeId),
                [notice.noticeId],
              );
            }),
        );
      });
    },
  );
}

const Count = Schema.Struct({ count: Schema.Int });

/** The one row of a count query, decoded. */
const countOf = <E, R>(execute: () => Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  SqlSchema.findOneOption({ Request: Schema.Void, Result: Count, execute })(undefined).pipe(
    Effect.map(Option.getOrUndefined),
  );

describe.skipIf(databaseUrl === "")(
  `NoticeIndex: drizzle physical tables & concurrency${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    layer(DrizzleNoticeIndex(url).pipe(Layer.provide(Migrated)))((it) => {
      it.effect(
        "leaves zero physical rows in notifications.readers and notifications.read_marks after forget before address, and consumes read_marks on address",
        () =>
          Effect.gen(function* () {
            const index = yield* NoticeIndex;
            const sql = yield* SQL.Postgres({ url });
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const forgotten = UserId.make(`user-${unique()}`);
            const reader = UserId.make(`user-${unique()}`);
            const notice = noticeOf(ws, "2026-11-30T09:00:00Z");

            yield* index.read(forgotten, notice.noticeId);
            yield* index.forget(forgotten);
            yield* index.read(reader, notice.noticeId);
            yield* index.issue([notice]);
            yield* index.address(notice.noticeId, [forgotten, reader]);

            const forgottenReaders = yield* countOf(
              () => sql`
              SELECT count(*)::int AS count FROM notifications.readers WHERE user_id = ${forgotten}
            `,
            );
            const forgottenMarks = yield* countOf(
              () => sql`
              SELECT count(*)::int AS count FROM notifications.read_marks WHERE user_id = ${forgotten}
            `,
            );
            const readerMarks = yield* countOf(
              () => sql`
              SELECT count(*)::int AS count FROM notifications.read_marks
              WHERE user_id = ${reader} AND notice_id = ${notice.noticeId}
            `,
            );
            assert.strictEqual(forgottenReaders?.count, 0);
            assert.strictEqual(forgottenMarks?.count, 0);
            assert.strictEqual(readerMarks?.count, 0);
            const readerUnread = yield* index.unread(reader);
            assert.strictEqual(readerUnread, 0);
          }).pipe(Effect.scoped),
      );

      it.effect("reconciles concurrent address against read, readAll, and forget", () =>
        Effect.gen(function* () {
          const index = yield* NoticeIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const [readUser, allReadUser, forgottenUser] = [
            UserId.make(`user-${unique()}`),
            UserId.make(`user-${unique()}`),
            UserId.make(`user-${unique()}`),
          ];
          const notice = noticeOf(ws, "2026-11-30T09:00:00Z");
          yield* index.issue([notice]);

          yield* Effect.all(
            [
              index.address(notice.noticeId, [readUser, allReadUser, forgottenUser]),
              index.read(readUser, notice.noticeId),
              index.readAll(allReadUser, notice.issuedAt),
              index.forget(forgottenUser),
            ],
            { concurrency: "unbounded" },
          );

          const readUnread = yield* index.unread(readUser);
          assert.strictEqual(readUnread, 0);
          const allReadUnread = yield* index.unread(allReadUser);
          assert.strictEqual(allReadUnread, 0);
          const forgottenUnread = yield* index.unread(forgottenUser);
          assert.strictEqual(forgottenUnread, 0);
          assert.deepStrictEqual((yield* index.page(forgottenUser, false, first(10))).entries, []);
          assert.deepStrictEqual(
            (yield* index.page(readUser, false, first(10))).entries.map((row) => row.read),
            [true],
          );
          assert.deepStrictEqual(
            (yield* index.page(allReadUser, false, first(10))).entries.map((row) => row.read),
            [true],
          );
        }),
      );
    });
  },
);
