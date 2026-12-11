import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { TargetDropped } from "../src/Post/DropTarget.command.ts";
import { PostEdited } from "../src/Post/EditPost.command.ts";
import { InvalidCursor, List } from "../src/Post/List.query.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { cursorOf } from "../src/Post/PostIndex.ts";
import { PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { PublishingStarted } from "../src/Post/StartPublishing.command.ts";
import { QueueId, slotIdOf } from "../src/Queue/Slot.id.ts";
import { Month } from "../src/Schedule/Schedule.ts";
import { PostTags } from "../src/Tag/PostTags.aggregate.ts";
import { TagId } from "../src/Tag/Tag.id.ts";
import { PostTagged } from "../src/Tag/TagPost.command.ts";
import {
  as,
  at,
  bluesky,
  created,
  hello,
  mastodon,
  oneTarget,
  scheduleAt,
  scheduled,
  story,
  t1,
  t2,
  twoTargets,
  ws,
} from "./fixtures.ts";

// The workspace's list of posts, filtered and ordered by the index the
// `PostLedger` projection writes. Synthetic ids and text only.

const idOf = (n: number) => PostId.make(`post-list-${n}`);
const ref = (n: number) => Post.ref(idOf(n));
const reader = ["post:read"];
const launch = TagId.make("tag-launch");
const news = TagId.make("tag-news");
const mornings = QueueId.make("queue-mornings");
// Where a page of one post, oldest written first, ends: after post 1.
const afterFirst = cursorOf(
  {
    postId: idOf(1),
    workspaceId: ws,
    status: "draft",
    result: null,
    scheduledAt: null,
    createdAt: at("2026-11-30T09:00:00Z"),
    socialAccountIds: [],
    tagIds: [],
    queueId: null,
    firstLine: null,
  },
  "createdAsc",
);
const ids = (page: { readonly entries: ReadonlyArray<{ readonly postId: PostId }> }) =>
  page.entries.map((row) => row.postId);

const queued = (iso: string) =>
  PostScheduled.make({
    schedule: scheduleAt(iso),
    revision: 1,
    slot: slotIdOf(mornings, at(iso)),
    month: Month.make(iso.slice(0, 7)),
    freed: { slot: null, month: null },
  });

// Three posts written a minute apart: 1 a draft on Mastodon, tagged
// launch; 2 on both accounts, queued for 3 December, then sent and
// published; 3 on Bluesky, given 2 December by hand, tagged news.
const three = [
  Story.clock("2026-11-30T09:00:00Z"),
  Story.given(ref(1), created(hello, oneTarget)),
  Story.given(PostTags.ref(idOf(1)), PostTagged.make({ workspaceId: ws, tagIds: [launch] })),
  Story.clock("2026-11-30T09:01:00Z"),
  Story.given(
    ref(2),
    created(hello, twoTargets),
    queued("2026-12-03T08:00:00Z"),
    PublishingStarted.make({ revision: 1 }),
  ),
  Story.given(ref(2), PostFinished.make({ result: "published" })),
  Story.clock("2026-11-30T09:02:00Z"),
  Story.given(
    ref(3),
    created(hello, [{ targetId: t2, socialAccountId: bluesky }]),
    scheduled("2026-12-02T10:00:00Z"),
  ),
  Story.given(PostTags.ref(idOf(3)), PostTagged.make({ workspaceId: ws, tagIds: [news, launch] })),
] as const;

describe("a workspace's posts are listed", () => {
  it.effect("newest written first, with their social accounts, tags and queue", () =>
    story(
      as(reader),
      ...three,
      Story.query(List, {}, (page) => {
        assert.deepStrictEqual(ids(page), [idOf(3), idOf(2), idOf(1)]);
        const [third, second, first] = page.entries;
        assert.deepStrictEqual(third?.socialAccountIds, [bluesky]);
        assert.deepStrictEqual(third?.tagIds, [news, launch]);
        assert.isNull(third?.queueId);
        // The queue that gave it its time stays once it went out.
        assert.deepStrictEqual(second?.socialAccountIds, [mastodon, bluesky]);
        assert.strictEqual(second?.queueId, mornings);
        assert.strictEqual(second?.result, "published");
        assert.deepStrictEqual(first?.tagIds, [launch]);
      }),
    ),
  );

  it.effect("by social account, tag, queue and result, each a list any of which matches", () =>
    story(
      as(reader),
      ...three,
      Story.query(List, { socialAccountIds: [mastodon] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(2), idOf(1)]),
      ),
      Story.query(List, { socialAccountIds: [bluesky, mastodon] }, (page) =>
        assert.strictEqual(page.entries.length, 3),
      ),
      Story.query(List, { tagIds: [news] }, (page) => assert.deepStrictEqual(ids(page), [idOf(3)])),
      Story.query(List, { tagIds: [launch] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(3), idOf(1)]),
      ),
      Story.query(List, { queueIds: [mornings] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(2)]),
      ),
      Story.query(List, { result: "published" }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(2)]),
      ),
      Story.query(List, { result: "failed" }, []),
      Story.query(List, { tagIds: [] }, []),
      Story.query(List, { status: "scheduled", tagIds: [launch] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(3)]),
      ),
      Story.query(List, { statuses: ["scheduled", "draft"] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(3), idOf(1)]),
      ),
      Story.query(List, { statuses: [] }, []),
    ),
  );

  it.effect(
    "by multiple statuses (e.g. scheduled + publishing together) without changing single-status filtering",
    () =>
      story(
        as(reader),
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(ref(1), created(hello, oneTarget)),
        Story.clock("2026-11-30T09:01:00Z"),
        Story.given(ref(2), created(hello, oneTarget), scheduled("2026-12-02T10:00:00Z")),
        Story.clock("2026-11-30T09:02:00Z"),
        Story.given(
          ref(3),
          created(hello, oneTarget),
          scheduled("2026-12-02T11:00:00Z"),
          PublishingStarted.make({ revision: 1 }),
        ),
        Story.query(List, { status: "scheduled" }, (page) =>
          assert.deepStrictEqual(ids(page), [idOf(2)]),
        ),
        Story.query(List, { statuses: ["scheduled", "publishing"] }, (page) =>
          assert.deepStrictEqual(ids(page), [idOf(3), idOf(2)]),
        ),
        Story.query(List, { statuses: ["publishing"] }, (page) =>
          assert.deepStrictEqual(ids(page), [idOf(3)]),
        ),
        Story.query(List, { statuses: [] }, []),
      ),
  );

  it.effect("by the post's time, leaving out those with none, and within a range", () =>
    story(
      as(reader),
      ...three,
      Story.query(List, { sort: "scheduledAsc" }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(3), idOf(2)]),
      ),
      Story.query(List, { sort: "scheduledDesc" }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(2), idOf(3)]),
      ),
      Story.query(List, { sort: "createdAsc" }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(1), idOf(2), idOf(3)]),
      ),
      Story.query(
        List,
        { from: at("2026-12-02T00:00:00Z"), before: at("2026-12-03T00:00:00Z") },
        (page) => assert.deepStrictEqual(ids(page), [idOf(3)]),
      ),
      // `from` is included, `before` excluded.
      Story.query(
        List,
        { from: at("2026-12-03T08:00:00Z"), before: at("2026-12-04T00:00:00Z") },
        (page) => assert.deepStrictEqual(ids(page), [idOf(2)]),
      ),
      Story.query(
        List,
        { from: at("2026-12-01T00:00:00Z"), before: at("2026-12-03T08:00:00Z") },
        (page) => assert.deepStrictEqual(ids(page), [idOf(3)]),
      ),
    ),
  );

  it.effect("page by page in the order asked, from the cursor the page gave", () =>
    story(
      as(reader),
      ...three,
      Story.query(
        List,
        { sort: "createdAsc" },
        (page) => {
          assert.deepStrictEqual(ids(page), [idOf(1)]);
          assert.strictEqual(page.cursor, afterFirst);
        },
        { take: 1 },
      ),
      Story.query(
        List,
        { sort: "createdAsc" },
        (page) => assert.deepStrictEqual(ids(page), [idOf(2), idOf(3)]),
        {
          after: afterFirst,
          take: 10,
        },
      ),
    ),
  );

  it.effect("a cursor given in another order is refused", () =>
    story(
      as(reader),
      Story.query(List, {}, undefined, { after: afterFirst, take: 10 }),
      Story.rejected(InvalidCursor.make()),
    ),
  );

  it.effect("a social account taken off a post, or left out by an edit, no longer lists it", () =>
    story(
      as(reader),
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(
        ref(1),
        created(hello, twoTargets),
        scheduled("2026-12-02T10:00:00Z"),
        TargetDropped.make({ targetId: t1 }),
      ),
      Story.query(List, { socialAccountIds: [mastodon] }, []),
      Story.query(List, { socialAccountIds: [bluesky] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(1)]),
      ),
      Story.given(
        ref(4),
        created(hello, twoTargets),
        PostEdited.make({ content: hello, targets: oneTarget }),
      ),
      Story.query(List, { socialAccountIds: [bluesky] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(1)]),
      ),
      Story.query(List, { socialAccountIds: [mastodon] }, (page) =>
        assert.deepStrictEqual(ids(page), [idOf(4)]),
      ),
    ),
  );

  it.effect("a member without post:read lists nothing", () =>
    story(
      as(["post:create"]),
      Story.query(List, {}),
      Story.rejected(MissingPermission.make({ permission: "post:read" })),
    ),
  );
});
