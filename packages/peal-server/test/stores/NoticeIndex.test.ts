import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
              assert.strictEqual(yield* index.unread(bo), 1);
              assert.deepStrictEqual(yield* index.ofWorkspace(ws), [notice.noticeId]);
            }),
        );

        it.effect("gives a notice no longer kept no readers", () =>
          Effect.gen(function* () {
            const index = yield* NoticeIndex;
            const ana = UserId.make(`user-${unique()}`);
            yield* index.address(NoticeId.make(`test:gone:${unique()}`), [ana]);
            assert.strictEqual(yield* index.unread(ana), 0);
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
              assert.strictEqual(yield* index.unread(ana), 0);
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
            assert.strictEqual(yield* index.unread(ana), 0);
            assert.strictEqual(yield* index.unread(bo), 2);
            yield* index.remove(a.noticeId);
            assert.deepStrictEqual(
              (yield* index.page(bo, false, first(10))).entries.map((row) => row.noticeId),
              [b.noticeId],
            );
            assert.deepStrictEqual(yield* index.ofWorkspace(ws), [b.noticeId]);
          }),
        );
      });
    },
  );
}
