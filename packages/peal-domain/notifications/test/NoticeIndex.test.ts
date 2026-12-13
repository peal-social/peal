import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type Issue, MemoryNoticeIndex, NoticeIndex } from "../src/Inbox/NoticeIndex.ts";
import type { Kind } from "../src/Notice/Kind.ts";
import { NoticeId } from "../src/Notice/Notice.id.ts";

const ws = WorkspaceId.make("ws-dual-proj");
const kind: Kind = {
  _tag: "PostPublished",
  postId: PostId.make("post-dual-proj"),
  socialAccountId: null,
};

const noticeAt = (id: string, iso: string): Issue => ({
  noticeId: NoticeId.make(id),
  workspaceId: ws,
  kind,
  issuedAt: DateTime.makeUnsafe(iso),
});

describe("NoticeIndex dual-projection reconciliation (memory)", () => {
  layer(MemoryNoticeIndex)((it) => {
    it.effect("reconciles AllRead flushing before NoticeAddressed", () =>
      Effect.gen(function* () {
        const index = yield* NoticeIndex;
        const user = UserId.make("u-all-read-before-address");
        const earlier = noticeAt("dual:all-read:1", "2026-11-30T09:00:00Z");
        const later = noticeAt("dual:all-read:2", "2026-11-30T11:00:00Z");
        yield* index.readAll(user, DateTime.makeUnsafe("2026-11-30T10:00:00Z"));
        yield* index.issue([earlier, later]);
        yield* index.address(earlier.noticeId, [user]);
        yield* index.address(later.noticeId, [user]);
        const unread = yield* index.unread(user);
        assert.strictEqual(unread, 1);
        const page = yield* index.page(user, false, { after: undefined, take: 10 });
        assert.deepStrictEqual(
          page.entries.map((row) => [row.noticeId, row.read]),
          [
            [later.noticeId, false],
            [earlier.noticeId, true],
          ],
        );
      }),
    );

    it.effect("reconciles NoticeRead flushing before NoticeAddressed", () =>
      Effect.gen(function* () {
        const index = yield* NoticeIndex;
        const user = UserId.make("u-read-before-address");
        const notice = noticeAt("dual:read:1", "2026-11-30T09:00:00Z");
        yield* index.read(user, notice.noticeId);
        yield* index.issue([notice]);
        yield* index.address(notice.noticeId, [user]);
        const unread = yield* index.unread(user);
        assert.strictEqual(unread, 0);
        const page = yield* index.page(user, false, { after: undefined, take: 10 });
        assert.deepStrictEqual(
          page.entries.map((row) => [row.noticeId, row.read]),
          [[notice.noticeId, true]],
        );
      }),
    );

    it.effect("reconciles PersonForgotten flushing before NoticeAddressed", () =>
      Effect.gen(function* () {
        const index = yield* NoticeIndex;
        const forgotten = UserId.make("u-forgotten-before-address");
        const active = UserId.make("u-active-alongside-forgotten");
        const notice = noticeAt("dual:forget:1", "2026-11-30T09:00:00Z");
        yield* index.read(forgotten, notice.noticeId);
        yield* index.forget(forgotten);
        yield* index.issue([notice]);
        yield* index.address(notice.noticeId, [forgotten, active]);
        const forgottenUnread = yield* index.unread(forgotten);
        assert.strictEqual(forgottenUnread, 0);
        assert.deepStrictEqual(
          (yield* index.page(forgotten, false, { after: undefined, take: 10 })).entries,
          [],
        );
        const activeUnread = yield* index.unread(active);
        assert.strictEqual(activeUnread, 1);
      }),
    );
  });
});
