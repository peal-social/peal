import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import {
  PostScheduled,
  SchedulePost,
  SlotNeedsTime,
  SlotTaken,
} from "../src/Post/SchedulePost.command.ts";
import { ChangeQueue, QueueChanged } from "../src/Queue/ChangeQueue.command.ts";
import { CreateQueue, QueueCreated } from "../src/Queue/CreateQueue.command.ts";
import { FreeSlot, SlotFreed } from "../src/Queue/FreeSlot.command.ts";
import { Queue } from "../src/Queue/Queue.aggregate.ts";
import { QueueHasNoRoom } from "../src/Queue/QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "../src/Queue/QueueNotFound.rejection.ts";
import { QueueRemoved, RemoveQueue } from "../src/Queue/RemoveQueue.command.ts";
import { QueueId, slotIdOf } from "../src/Queue/Slot.id.ts";
import { SlotHeld } from "../src/Queue/SlotHeld.event.ts";
import { Name, NameFreed, NameInUse, NameTaken } from "../src/Saved/Name.aggregate.ts";
import { nameKeyOf } from "../src/Saved/Name.id.ts";
import {
  DefaultQueueChosen,
  LimitReached,
  Saved,
  Shelved,
  Unshelved,
} from "../src/Saved/Saved.aggregate.ts";
import { Month, type When } from "../src/Schedule/Schedule.ts";
import type { WeeklyTime } from "../src/Schedule/Week.ts";
import {
  author,
  as,
  at,
  contributor,
  created,
  granted,
  hello,
  known,
  mastodon,
  november,
  otherWs,
  paris,
  post,
  postId,
  scheduleAt,
  scheduler,
  standing,
  story,
  utc,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only. 30 November 2026 is a Monday; Paris is an
// hour ahead of UTC then.

const queueId = QueueId.make("queue-1");
const queue = Queue.ref(queueId);
const saved = Saved.ref(ws);
const name = (text: string) => Name.ref(nameKeyOf(ws, "queue", text));
const december = Month.make("2026-12");
const fingerprints = Fingerprints.ref(mastodon);
const other = PostId.make("post-2");

const mondayAndWednesday: ReadonlyArray<WeeklyTime> = [
  { day: "monday", time: { hour: 10, minute: 0 } },
  { day: "wednesday", time: { hour: 10, minute: 0 } },
];

const opened = (week: ReadonlyArray<WeeklyTime> = mondayAndWednesday) =>
  QueueCreated.make({
    workspaceId: ws,
    name: "Mornings",
    week,
    timeZone: paris,
    socialAccountIds: [mastodon],
  });

const create = (over: Partial<{ queueId: QueueId; name: string; isDefault: boolean }> = {}) =>
  CreateQueue.make({
    queueId: over.queueId ?? queueId,
    workspaceId: ws,
    isDefault: over.isDefault ?? false,
    name: over.name ?? "Mornings",
    week: mondayAndWednesday,
    timeZone: paris,
    socialAccountIds: [mastodon],
  });

const schedule = (when: When, onQueue: QueueId | null = queueId) =>
  SchedulePost.make({ postId, workspaceId: ws, when, queueId: onQueue });

const next: When = { _tag: "NextSlot" };
const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });
const kept = (iso: string) =>
  Story.then(fingerprints, FingerprintKept.make({ postId, digest: digestOf(hello), at: at(iso) }));
const scheduledOn = (
  iso: string,
  month = november,
  revision = 1,
  freed = { slot: null, month: null },
) =>
  PostScheduled.make({
    scheduledBy: author,
    schedule: scheduleAt(iso),
    revision,
    slot: slotIdOf(queueId, at(iso)),
    month,
    freed,
  });

describe("saving a queue", () => {
  it.effect("the workspace's first queue takes its name, counts, and is the default", () =>
    story(
      as(scheduler),
      Story.when(create()),
      Story.then(queue, opened()),
      Story.then(name("mornings"), NameTaken.make({ itemId: queueId })),
      Story.then(
        saved,
        Shelved.make({ kind: "queue", itemId: queueId }),
        DefaultQueueChosen.make({ queueId }),
      ),
      Story.replied({ name: "Mornings" }),
    ),
  );

  it.effect("a name another queue has, whatever its case, is refused", () =>
    story(
      Story.given(name("mornings"), NameTaken.make({ itemId: "queue-0" })),
      as(scheduler),
      Story.when(create({ name: "MORNINGS" })),
      Story.rejected(NameInUse.make({ name: "MORNINGS" })),
      Story.then(queue),
    ),
  );

  it.effect("a workspace keeps 20 queues", () =>
    story(
      Story.given(
        saved,
        ...Array.from({ length: 20 }, (_, n) =>
          Shelved.make({ kind: "queue", itemId: `queue-old-${n}` }),
        ),
      ),
      as(scheduler),
      Story.when(create()),
      Story.rejected(LimitReached.make({ kind: "queue", maximum: 20 })),
    ),
  );

  it.effect("a member who may not change posts saves no queue", () =>
    story(
      as(["post:read"]),
      Story.when(create()),
      Story.rejected(MissingPermission.make({ permission: "post:update" })),
    ),
  );

  it.effect("renamed, a queue lets its former name go; the default moves with it", () =>
    story(
      Story.given(queue, opened()),
      Story.given(name("mornings"), NameTaken.make({ itemId: queueId })),
      Story.given(
        saved,
        Shelved.make({ kind: "queue", itemId: queueId }),
        DefaultQueueChosen.make({ queueId: QueueId.make("queue-0") }),
      ),
      as(scheduler),
      Story.when(
        ChangeQueue.make({
          queueId,
          workspaceId: ws,
          isDefault: true,
          name: "Evenings",
          week: mondayAndWednesday,
          timeZone: paris,
          socialAccountIds: [mastodon],
        }),
      ),
      Story.then(
        queue,
        QueueChanged.make({
          name: "Evenings",
          week: mondayAndWednesday,
          timeZone: paris,
          socialAccountIds: [mastodon],
          freedName: nameKeyOf(ws, "queue", "Mornings"),
        }),
      ),
      Story.then(name("evenings"), NameTaken.make({ itemId: queueId })),
      Story.then(saved, DefaultQueueChosen.make({ queueId })),
      Story.then(name("mornings"), NameFreed.make({ itemId: queueId })),
    ),
  );

  it.effect("another workspace's queue is not found", () =>
    story(
      Story.given(
        queue,
        QueueCreated.make({
          workspaceId: otherWs,
          name: "Theirs",
          week: [],
          timeZone: utc,
          socialAccountIds: [],
        }),
      ),
      as(scheduler),
      Story.when(
        ChangeQueue.make({
          queueId,
          workspaceId: ws,
          isDefault: false,
          name: "Mine",
          week: [],
          timeZone: utc,
          socialAccountIds: [],
        }),
      ),
      Story.rejected(QueueNotFound.make({ queueId })),
    ),
  );
});

describe("a post added to a queue", () => {
  it.effect("takes the queue's next free time, in the queue's zone", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(queue, opened()),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(next)),
      // Monday 10:00 in Paris.
      Story.then(post, scheduledOn("2026-11-30T09:00:00Z")),
      Story.then(queue, SlotHeld.make({ postId, at: at("2026-11-30T09:00:00Z") })),
      kept("2026-11-30T09:00:00Z"),
      standing("Scheduled", 1),
    ),
  );

  it.effect(
    "skips a time another post holds, into the next month when that is where it lands",
    () =>
      story(
        Story.clock("2026-11-30T08:00:00Z"),
        Story.given(
          queue,
          opened(),
          SlotHeld.make({ postId: other, at: at("2026-11-30T09:00:00Z") }),
        ),
        Story.given(post, created()),
        as(scheduler),
        granted(december),
        known(),
        Story.when(schedule(next)),
        // Wednesday 2 December, 10:00 in Paris.
        Story.then(post, scheduledOn("2026-12-02T09:00:00Z", december)),
        Story.then(queue, SlotHeld.make({ postId, at: at("2026-12-02T09:00:00Z") })),
        kept("2026-12-02T09:00:00Z"),
      ),
  );

  it.effect("a queue without times has no room", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(queue, opened([])),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(next)),
      Story.rejected(QueueHasNoRoom.make({ queueId, reason: "noSlots" })),
    ),
  );

  it.effect("the next free time needs a queue, and a queue's time is never now", () =>
    story(
      Story.given(queue, opened()),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(next, null)),
      Story.rejected(SlotNeedsTime.make()),
      Story.when(schedule({ _tag: "Now", timeZone: paris })),
      Story.rejected(SlotNeedsTime.make()),
    ),
  );

  it.effect("a queue the workspace does not have is not found", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(next)),
      Story.rejected(QueueNotFound.make({ queueId })),
    ),
  );
});

describe("a post at a time of its own in a queue", () => {
  it.effect("holds that time, with its time, in one decision", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(queue, opened()),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(instant("2026-11-30T15:00:00Z"))),
      Story.then(post, scheduledOn("2026-11-30T15:00:00Z")),
      Story.then(queue, SlotHeld.make({ postId, at: at("2026-11-30T15:00:00Z") })),
      kept("2026-11-30T15:00:00Z"),
    ),
  );

  it.effect(
    "a time another post holds is refused, and neither the post nor the queue changes",
    () =>
      story(
        Story.clock("2026-11-30T08:00:00Z"),
        Story.given(
          queue,
          opened(),
          SlotHeld.make({ postId: other, at: at("2026-11-30T09:00:00Z") }),
        ),
        Story.given(post, created()),
        as(scheduler),
        granted(),
        known(),
        Story.when(schedule(instant("2026-11-30T09:00:00Z"))),
        Story.rejected(SlotTaken.make({ slotId: slotIdOf(queueId, at("2026-11-30T09:00:00Z")) })),
        Story.then(post),
        Story.then(queue),
      ),
  );

  it.effect(
    "moved off its time, the post frees it; a time another post took meanwhile stays its",
    () =>
      story(
        Story.clock("2026-11-30T08:00:00Z"),
        Story.given(queue, opened(), SlotHeld.make({ postId, at: at("2026-11-30T09:00:00Z") })),
        Story.given(post, created(), scheduledOn("2026-11-30T09:00:00Z")),
        as(scheduler),
        granted(),
        known(),
        Story.when(
          SchedulePost.make({
            postId,
            workspaceId: ws,
            when: instant("2026-11-30T11:00:00Z"),
            queueId: null,
          }),
        ),
        Story.then(
          post,
          PostScheduled.make({
            scheduledBy: author,
            schedule: scheduleAt("2026-11-30T11:00:00Z"),
            revision: 2,
            slot: null,
            month: november,
            freed: { slot: slotIdOf(queueId, at("2026-11-30T09:00:00Z")), month: null },
          }),
        ),
        Story.then(queue, SlotFreed.make({ postId, at: at("2026-11-30T09:00:00Z") })),
        kept("2026-11-30T11:00:00Z"),
        Story.when(
          FreeSlot.make({ slotId: slotIdOf(queueId, at("2026-11-30T09:00:00Z")), postId: other }),
        ),
        Story.then(queue),
      ),
  );
});

describe("changing or removing a queue", () => {
  it.effect("a new week moves no post: those placed keep their times", () =>
    story(
      Story.given(queue, opened(), SlotHeld.make({ postId, at: at("2026-11-30T09:00:00Z") })),
      Story.given(post, created(), scheduledOn("2026-11-30T09:00:00Z")),
      Story.given(name("mornings"), NameTaken.make({ itemId: queueId })),
      as(scheduler),
      Story.when(
        ChangeQueue.make({
          queueId,
          workspaceId: ws,
          isDefault: false,
          name: "Mornings",
          week: [{ day: "friday", time: { hour: 8, minute: 30 } }],
          timeZone: paris,
          socialAccountIds: [mastodon],
        }),
      ),
      Story.then(
        queue,
        QueueChanged.make({
          name: "Mornings",
          week: [{ day: "friday", time: { hour: 8, minute: 30 } }],
          timeZone: paris,
          socialAccountIds: [mastodon],
          freedName: null,
        }),
      ),
      Story.then(post),
    ),
  );

  it.effect("removed, a queue's posts keep their times, and none is added to it again", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(
        queue,
        opened(),
        SlotHeld.make({ postId: other, at: at("2026-11-30T09:00:00Z") }),
      ),
      Story.given(
        saved,
        Shelved.make({ kind: "queue", itemId: queueId }),
        DefaultQueueChosen.make({ queueId }),
      ),
      Story.given(name("mornings"), NameTaken.make({ itemId: queueId })),
      Story.given(post, created()),
      as(scheduler),
      Story.when(RemoveQueue.make({ queueId })),
      Story.then(queue, QueueRemoved.make({ freedName: nameKeyOf(ws, "queue", "Mornings") })),
      Story.then(name("mornings"), NameFreed.make({ itemId: queueId })),
      Story.then(saved, Unshelved.make({ kind: "queue", itemId: queueId })),
      granted(),
      known(),
      Story.when(schedule(next)),
      Story.rejected(QueueNotFound.make({ queueId })),
    ),
  );

  it.effect("a member who may only write posts removes no queue", () =>
    story(
      Story.given(queue, opened()),
      as(contributor.filter((permission) => permission !== "post:update")),
      Story.when(RemoveQueue.make({ queueId })),
      Story.rejected(MissingPermission.make({ permission: "post:update" })),
    ),
  );
});
