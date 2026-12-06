import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { requestIdOf } from "../src/Approval/Request.id.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { ApprovalRequested, PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import { QueueCreated } from "../src/Queue/CreateQueue.command.ts";
import { SlotFreed } from "../src/Queue/FreeSlot.command.ts";
import { Queue, reshufflePlan } from "../src/Queue/Queue.aggregate.ts";
import { QueueHasNoRoom } from "../src/Queue/QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "../src/Queue/QueueNotFound.rejection.ts";
import { PutBack, QueueReshuffled, ReshuffleQueue } from "../src/Queue/ReshuffleQueue.command.ts";
import { stillPlanned } from "../src/Queue/Reshuffling.policy.ts";
import { QueueId, slotIdOf } from "../src/Queue/Slot.id.ts";
import { SlotHeld } from "../src/Queue/SlotHeld.event.ts";
import { Timetable } from "../src/Queue/Timetable.view.ts";
import { Month } from "../src/Schedule/Schedule.ts";
import type { WeeklyTime } from "../src/Schedule/Week.ts";
import {
  as,
  at,
  author,
  hello,
  mastodon,
  paris,
  scheduleAt,
  scheduler,
  story,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only. 30 November 2026 is a Monday; Paris is an
// hour ahead of UTC then, so 10:00 there is 09:00 UTC.

const queueId = QueueId.make("queue-1");
const queue = Queue.ref(queueId);
const first = PostId.make("post-1");
const second = PostId.make("post-2");
const december = Month.make("2026-12");
const november = Month.make("2026-11");

const mondayAndWednesday: ReadonlyArray<WeeklyTime> = [
  { day: "monday", time: { hour: 10, minute: 0 } },
  { day: "wednesday", time: { hour: 10, minute: 0 } },
];
const wednesdays: ReadonlyArray<WeeklyTime> = [{ day: "wednesday", time: { hour: 10, minute: 0 } }];

const opened = (week: ReadonlyArray<WeeklyTime> = mondayAndWednesday) =>
  QueueCreated.make({
    workspaceId: ws,
    name: "Mornings",
    week,
    timeZone: paris,
    socialAccountIds: [mastodon],
  });

const createdPost = (postId: PostId) =>
  PostCreated.make({
    workspaceId: ws,
    authorId: author,
    content: hello,
    targets: [{ targetId: PostTargetId.make(`${postId}/target`), socialAccountId: mastodon }],
  });

const onQueue = (
  iso: string,
  revision = 1,
  month = december,
  freed: { slot: ReturnType<typeof slotIdOf> | null; month: Month | null } = {
    slot: null,
    month: null,
  },
) =>
  PostScheduled.make({
    scheduledBy: author,
    schedule: scheduleAt(iso),
    revision,
    slot: slotIdOf(queueId, at(iso)),
    month,
    freed,
  });

const move = (postId: PostId, from: string, to: string) => ({ postId, from: at(from), to: at(to) });
const by = { userId: author };

describe("reshuffling a queue", () => {
  it.effect(
    "its waiting posts take its times from now, in the order of their times; each post moves under a new revision",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(Post.ref(first), createdPost(first), onQueue("2026-12-07T09:00:00Z")),
        Story.given(Post.ref(second), createdPost(second), onQueue("2026-12-09T09:00:00Z")),
        Story.given(
          queue,
          opened(),
          SlotHeld.make({ postId: first, at: at("2026-12-07T09:00:00Z") }),
          SlotHeld.make({ postId: second, at: at("2026-12-09T09:00:00Z") }),
        ),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(
          queue,
          QueueReshuffled.make({
            moves: [
              move(first, "2026-12-07T09:00:00Z", "2026-12-02T09:00:00Z"),
              move(second, "2026-12-09T09:00:00Z", "2026-12-07T09:00:00Z"),
            ],
            by,
          }),
        ),
        Story.replied({ moved: 2 }),
        Story.then(
          Post.ref(first),
          onQueue("2026-12-02T09:00:00Z", 2, december, {
            slot: slotIdOf(queueId, at("2026-12-07T09:00:00Z")),
            month: null,
          }),
        ),
        Story.then(
          Post.ref(second),
          onQueue("2026-12-07T09:00:00Z", 2, december, {
            slot: slotIdOf(queueId, at("2026-12-09T09:00:00Z")),
            month: null,
          }),
        ),
        Story.then(
          Fingerprints.ref(mastodon),
          Story.anyOrder(
            FingerprintKept.make({
              postId: first,
              digest: digestOf(hello),
              at: at("2026-12-02T09:00:00Z"),
            }),
            FingerprintKept.make({
              postId: second,
              digest: digestOf(hello),
              at: at("2026-12-07T09:00:00Z"),
            }),
          ),
        ),
        Story.view(
          Timetable,
          queue,
          (state) =>
            state._tag === "Kept" &&
            state.held.some(
              (held) =>
                held.postId === first &&
                held.at.epochMilliseconds === at("2026-12-02T09:00:00Z").epochMilliseconds,
            ) &&
            state.held.some(
              (held) =>
                held.postId === second &&
                held.at.epochMilliseconds === at("2026-12-07T09:00:00Z").epochMilliseconds,
            ),
        ),
        // Made again, the same plan moves nothing.
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(queue),
        Story.replied({ moved: 0 }),
      ),
  );

  it.effect(
    "a post waiting for an approval keeps its request, its asker's, for its new time",
    () => {
      const asked = (
        iso: string,
        revision: number,
        freed: { slot: ReturnType<typeof slotIdOf> | null; month: Month | null },
      ) =>
        ApprovalRequested.make({
          requestId: requestIdOf(first, 1),
          subjectHash: "subject-synthetic",
          requestedBy: author,
          asker: "person",
          schedule: scheduleAt(iso),
          revision,
          slot: slotIdOf(queueId, at(iso)),
          month: december,
          freed,
        });
      return story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(
          Post.ref(first),
          createdPost(first),
          asked("2026-12-07T09:00:00Z", 1, { slot: null, month: null }),
        ),
        Story.given(
          queue,
          opened(),
          SlotHeld.make({ postId: first, at: at("2026-12-07T09:00:00Z") }),
        ),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(
          queue,
          QueueReshuffled.make({
            moves: [move(first, "2026-12-07T09:00:00Z", "2026-12-02T09:00:00Z")],
            by,
          }),
        ),
        Story.then(
          Post.ref(first),
          asked("2026-12-02T09:00:00Z", 2, {
            slot: slotIdOf(queueId, at("2026-12-07T09:00:00Z")),
            month: null,
          }),
        ),
        Story.then(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({
            postId: first,
            digest: digestOf(hello),
            at: at("2026-12-02T09:00:00Z"),
          }),
        ),
      );
    },
  );

  it.effect(
    "a draft post that changed since the plan frees the new slot and does not re-occupy its old slot",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        // Back to draft, its slot not yet freed.
        Story.given(Post.ref(first), createdPost(first)),
        Story.given(
          queue,
          opened(),
          SlotHeld.make({ postId: first, at: at("2026-12-07T09:00:00Z") }),
        ),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(
          queue,
          QueueReshuffled.make({
            moves: [move(first, "2026-12-07T09:00:00Z", "2026-12-02T09:00:00Z")],
            by,
          }),
        ),
        Story.replied({ moved: 1 }),
        Story.then(queue, SlotFreed.make({ postId: first, at: at("2026-12-02T09:00:00Z") })),
        Story.then(Post.ref(first)),
        Story.state(queue, (state) => state._tag === "Kept" && state.held.length === 0),
      ),
  );

  it.effect(
    "a post unscheduled concurrently after QueueReshuffled occupies neither the new nor the old slot after PutBack",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        // QueueReshuffled already moved post-1 from 2026-12-07 (T3) -> 2026-12-02 (T2),
        // while Post(post-1) still thinks it holds T3.
        Story.given(Post.ref(first), createdPost(first), onQueue("2026-12-07T09:00:00Z")),
        Story.given(
          queue,
          opened(),
          SlotHeld.make({ postId: first, at: at("2026-12-07T09:00:00Z") }),
          QueueReshuffled.make({
            moves: [move(first, "2026-12-07T09:00:00Z", "2026-12-02T09:00:00Z")],
            by,
          }),
        ),
        as(scheduler),
        // Concurrent UnschedulePost frees T3 (a no-op on Queue because post-1 is at T2).
        Story.when(UnschedulePost.make({ postId: first })),
        Story.then(
          Post.ref(first),
          PostUnscheduled.make({
            revision: 2,
            freed: { slot: slotIdOf(queueId, at("2026-12-07T09:00:00Z")), month: december },
          }),
        ),
        Story.call(Allowance.release, { claimId: "post-1@2026-12" }),
        Story.succeed(Allowance.release, undefined),
        Story.then(queue),
        // PuttingBack runs after MovePost saw post-1 is Draft: frees T2 and does NOT re-hold T3.
        Story.when(
          PutBack.make({
            queueId,
            moves: [move(first, "2026-12-07T09:00:00Z", "2026-12-02T09:00:00Z")],
          }),
        ),
        Story.then(queue, SlotFreed.make({ postId: first, at: at("2026-12-02T09:00:00Z") })),
        Story.state(queue, (state) => state._tag === "Kept" && state.held.length === 0),
      ),
  );

  it.effect(
    "when a reshuffle's month is refused and a later post is already Draft, PutBack restores only the still-scheduled post",
    () =>
      story(
        Story.clock("2026-11-23T09:00:00Z"),
        Story.given(Post.ref(first), createdPost(first), onQueue("2026-12-02T09:00:00Z")),
        // second is already Draft while its old slot 2026-12-09 was still in Queue.held.
        Story.given(Post.ref(second), createdPost(second)),
        Story.given(
          queue,
          opened(wednesdays),
          SlotHeld.make({ postId: first, at: at("2026-12-02T09:00:00Z") }),
          SlotHeld.make({ postId: second, at: at("2026-12-09T09:00:00Z") }),
        ),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(
          queue,
          QueueReshuffled.make({
            moves: [
              move(first, "2026-12-02T09:00:00Z", "2026-11-25T09:00:00Z"),
              move(second, "2026-12-09T09:00:00Z", "2026-12-02T09:00:00Z"),
            ],
            by,
          }),
        ),
        Story.call(Allowance.claim, { claimId: "post-1@2026-11", month: november }),
        Story.succeed(Allowance.claim, { _tag: "Refused", month: november, reason: "monthFull" }),
        Story.then(
          queue,
          SlotFreed.make({ postId: first, at: at("2026-11-25T09:00:00Z") }),
          SlotFreed.make({ postId: second, at: at("2026-12-02T09:00:00Z") }),
          SlotHeld.make({ postId: first, at: at("2026-12-02T09:00:00Z") }),
        ),
        Story.state(
          queue,
          (state) =>
            state._tag === "Kept" &&
            state.held.length === 1 &&
            holds(state, first, "2026-12-02T09:00:00Z"),
        ),
      ),
  );

  it.effect("PutBack keeps the new slot when the post already moved onto it concurrently", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(Post.ref(first), createdPost(first), onQueue("2026-12-02T09:00:00Z")),
      Story.given(
        queue,
        opened(),
        SlotHeld.make({ postId: first, at: at("2026-12-07T09:00:00Z") }),
        QueueReshuffled.make({
          moves: [move(first, "2026-12-07T09:00:00Z", "2026-12-02T09:00:00Z")],
          by,
        }),
      ),
      Story.when(
        PutBack.make({
          queueId,
          moves: [move(first, "2026-12-07T09:00:00Z", "2026-12-02T09:00:00Z")],
        }),
      ),
      Story.then(queue),
      Story.state(
        queue,
        (state) =>
          state._tag === "Kept" &&
          state.held.length === 1 &&
          holds(state, first, "2026-12-02T09:00:00Z"),
      ),
    ),
  );

  it.effect(
    "a post moved to another month claims it first; refused, it and those after it keep their times",
    () =>
      story(
        Story.clock("2026-11-23T09:00:00Z"),
        Story.given(Post.ref(first), createdPost(first), onQueue("2026-12-02T09:00:00Z")),
        Story.given(
          queue,
          opened(wednesdays),
          SlotHeld.make({ postId: first, at: at("2026-12-02T09:00:00Z") }),
        ),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(
          queue,
          QueueReshuffled.make({
            moves: [move(first, "2026-12-02T09:00:00Z", "2026-11-25T09:00:00Z")],
            by,
          }),
        ),
        Story.call(Allowance.claim, { claimId: "post-1@2026-11", month: november }),
        Story.succeed(Allowance.claim, { _tag: "Refused", month: november, reason: "monthFull" }),
        Story.then(
          queue,
          SlotFreed.make({ postId: first, at: at("2026-11-25T09:00:00Z") }),
          SlotHeld.make({ postId: first, at: at("2026-12-02T09:00:00Z") }),
        ),
        Story.then(Post.ref(first)),
      ),
  );

  const holds = (state: unknown, postId: PostId, iso: string) =>
    typeof state === "object" &&
    state !== null &&
    "held" in state &&
    Array.isArray(state.held) &&
    state.held.some(
      (held: { postId: PostId; at: { epochMilliseconds: number } }) =>
        held.postId === postId && held.at.epochMilliseconds === at(iso).epochMilliseconds,
    );

  it.effect(
    "refused a month, the posts after it get their old times back, each one's own, whatever their order",
    () =>
      story(
        Story.clock("2026-11-23T09:00:00Z"),
        Story.given(Post.ref(first), createdPost(first), onQueue("2026-12-02T09:00:00Z")),
        Story.given(Post.ref(second), createdPost(second), onQueue("2026-12-09T09:00:00Z")),
        Story.given(
          queue,
          opened(wednesdays),
          SlotHeld.make({ postId: first, at: at("2026-12-02T09:00:00Z") }),
          SlotHeld.make({ postId: second, at: at("2026-12-09T09:00:00Z") }),
        ),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(
          queue,
          QueueReshuffled.make({
            moves: [
              move(first, "2026-12-02T09:00:00Z", "2026-11-25T09:00:00Z"),
              move(second, "2026-12-09T09:00:00Z", "2026-12-02T09:00:00Z"),
            ],
            by,
          }),
        ),
        Story.call(Allowance.claim, { claimId: "post-1@2026-11", month: november }),
        Story.succeed(Allowance.claim, { _tag: "Refused", month: november, reason: "monthFull" }),
        Story.then(
          queue,
          SlotFreed.make({ postId: first, at: at("2026-11-25T09:00:00Z") }),
          SlotFreed.make({ postId: second, at: at("2026-12-02T09:00:00Z") }),
          SlotHeld.make({ postId: first, at: at("2026-12-02T09:00:00Z") }),
          SlotHeld.make({ postId: second, at: at("2026-12-09T09:00:00Z") }),
        ),
        Story.then(Post.ref(first)),
        Story.then(Post.ref(second)),
        Story.view(
          Timetable,
          queue,
          (state) =>
            holds(state, first, "2026-12-02T09:00:00Z") &&
            holds(state, second, "2026-12-09T09:00:00Z"),
        ),
        // Delivered again, the reshuffle acts on no move: the queue holds no post's new time for it now.
        Story.state(
          queue,
          (state) =>
            state._tag === "Kept" &&
            stillPlanned(state, [
              move(first, "2026-12-02T09:00:00Z", "2026-11-25T09:00:00Z"),
              move(second, "2026-12-09T09:00:00Z", "2026-12-02T09:00:00Z"),
            ]).length === 0,
        ),
      ),
  );

  it.effect(
    "refused a month, a post before it that would move onto its time stays too: no time ends with two posts",
    () =>
      story(
        // Tuesday 24 November, 09:00 UTC. The first post waits on a Tuesday, the second on the Wednesday after.
        Story.clock("2026-11-24T09:00:00Z"),
        Story.given(
          Post.ref(first),
          createdPost(first),
          onQueue("2026-11-24T10:00:00Z", 1, november),
        ),
        Story.given(
          Post.ref(second),
          createdPost(second),
          onQueue("2026-11-25T09:00:00Z", 1, november),
        ),
        Story.given(
          queue,
          opened(wednesdays),
          SlotHeld.make({ postId: first, at: at("2026-11-24T10:00:00Z") }),
          SlotHeld.make({ postId: second, at: at("2026-11-25T09:00:00Z") }),
        ),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.then(
          queue,
          QueueReshuffled.make({
            moves: [
              move(first, "2026-11-24T10:00:00Z", "2026-11-25T09:00:00Z"),
              move(second, "2026-11-25T09:00:00Z", "2026-12-02T09:00:00Z"),
            ],
            by,
          }),
        ),
        Story.call(Allowance.claim, { claimId: "post-2@2026-12", month: december }),
        Story.succeed(Allowance.claim, { _tag: "Refused", month: december, reason: "monthFull" }),
        Story.then(
          queue,
          SlotFreed.make({ postId: first, at: at("2026-11-25T09:00:00Z") }),
          SlotFreed.make({ postId: second, at: at("2026-12-02T09:00:00Z") }),
          SlotHeld.make({ postId: first, at: at("2026-11-24T10:00:00Z") }),
          SlotHeld.make({ postId: second, at: at("2026-11-25T09:00:00Z") }),
        ),
        Story.then(Post.ref(first)),
        Story.then(Post.ref(second)),
      ),
  );

  it.effect(
    "a queue without times, another workspace's queue, or no post:schedule is refused",
    () =>
      story(
        Story.given(queue, opened([])),
        as(scheduler),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.rejected(QueueHasNoRoom.make({ queueId, reason: "noSlots" })),
        Story.when(ReshuffleQueue.make({ queueId: QueueId.make("queue-none") })),
        Story.rejected(QueueNotFound.make({ queueId: QueueId.make("queue-none") })),
        as(["post:read", "post:create", "post:update"]),
        Story.when(ReshuffleQueue.make({ queueId })),
        Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      ),
  );
});

describe("the plan, as a function", () => {
  it("is the same however often it is made, and two posts on one time end apart", () => {
    const now = at("2026-11-30T09:00:00Z");
    const kept = {
      _tag: "Kept" as const,
      workspaceId: ws,
      name: "Mornings",
      week: mondayAndWednesday,
      timeZone: paris,
      socialAccountIds: [mastodon],
      held: [
        { postId: second, at: at("2026-12-07T09:00:00Z") },
        { postId: first, at: at("2026-12-07T09:00:00Z") },
      ],
    };
    const plan = reshufflePlan(kept, now);
    if (plan === "noSlots") throw new Error("slots expected");
    const tos = plan.map((each) => [each.postId, each.to.epochMilliseconds]);
    const again = reshufflePlan(kept, now);
    if (
      JSON.stringify(
        again === "noSlots" ? [] : again.map((each) => [each.postId, each.to.epochMilliseconds]),
      ) !== JSON.stringify(tos)
    ) {
      throw new Error("the plan changed");
    }
    // post-1 comes first by id and takes the first time; post-2 takes the next, its own: it does not move.
    if (plan.length !== 1 || plan[0]?.postId !== first)
      throw new Error("not in time-then-id order");
  });
});
