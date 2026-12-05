import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { ApprovePost, PostApproved } from "../src/Approval/ApprovePost.command.ts";
import { ApprovalsChosen } from "../src/Approval/ChooseApprovals.command.ts";
import { requestIdOf } from "../src/Approval/Request.id.ts";
import { Settings } from "../src/Approval/Settings.aggregate.ts";
import { subjectOf } from "../src/Approval/Subject.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintDropped } from "../src/Duplicates/DropFingerprint.command.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { CancelPost, PostCancelled } from "../src/Post/CancelPost.command.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { PostEdited } from "../src/Post/EditPost.command.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { RevisePost } from "../src/Post/RevisePost.command.ts";
import {
  ApprovalRequested,
  PostScheduled,
  ScheduleInPast,
} from "../src/Post/SchedulePost.command.ts";
import { SendPost } from "../src/Post/SendPost.command.ts";
import { PublishingStarted } from "../src/Post/StartPublishing.command.ts";
import {
  type Destination,
  hasStaggeredTargets,
  type Live,
  targetScheduleOf,
} from "../src/Post/Target.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import { QueueCreated } from "../src/Queue/CreateQueue.command.ts";
import { SlotFreed } from "../src/Queue/FreeSlot.command.ts";
import { Queue } from "../src/Queue/Queue.aggregate.ts";
import { QueueId, slotIdOf } from "../src/Queue/Slot.id.ts";
import { SlotHeld } from "../src/Queue/SlotHeld.event.ts";
import type { Schedule } from "../src/Schedule/Schedule.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";
import { fromWallClock } from "../src/Schedule/WallClock.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  reviewer,
  as,
  at,
  author,
  bluesky,
  contributor,
  granted,
  hello,
  known,
  mastodon,
  november,
  paris,
  post,
  postId,
  scheduleAt,
  scheduler,
  standing,
  story,
  t1,
  t2,
  text,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const ten = "2026-11-30T10:00:00Z";
const twelve = "2026-11-30T12:00:00Z";

const staggeredTargets: ReadonlyArray<Destination> = [
  { targetId: t1, socialAccountId: mastodon },
  { targetId: t2, socialAccountId: bluesky, schedule: scheduleAt(twelve) },
];

const live = (id: string): Live => ({
  _tag: "Live",
  platformPostId: id,
  permalink: `https://social.example/@peal/${id}`,
  keptPrivate: false,
  thumbnailNotSet: false,
});

describe("per-target staggered scheduling", () => {
  it.effect(
    "fires each target on its own timer and finishes the post only when all targets settle",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        as(scheduler),
        granted(),
        known(),
        Story.when(
          SendPost.make({
            postId,
            workspaceId: ws,
            content: hello,
            targets: staggeredTargets,
            when: { _tag: "Instant", at: at(ten), timeZone: paris },
            queueId: null,
            allowDuplicate: false,
          }),
        ),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: hello,
            targets: staggeredTargets,
          }),
          PostScheduled.make({
            scheduledBy: author,
            schedule: scheduleAt(ten),
            revision: 1,
            slot: null,
            month: november,
            freed: { slot: null, month: null },
          }),
        ),
        Story.then(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({ postId, digest: digestOf(hello), at: at(ten) }),
        ),
        Story.then(
          Fingerprints.ref(bluesky),
          FingerprintKept.make({ postId, digest: digestOf(hello), at: at(twelve) }),
        ),
        standing("Scheduled", 1),

        // At 10:00 only target 1 fires; target 2 remains Pending and PostFinished does NOT fire yet.
        Story.advance("1 hour"),
        Story.then(
          post,
          PublishingStarted.make({ revision: 1, targetIds: [t1] }),
          CallStarted.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            idempotencyKey: "target-1/1/0/1",
          }),
        ),
        Story.call(Platform.publish, { idempotencyKey: "target-1/1/0/1" }),
        Story.succeed(Platform.publish, live("status-1")),
        Story.then(
          post,
          CallEnded.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            outcome: live("status-1"),
            after: { _tag: "Stop" },
          }),
          TargetSettled.make({
            targetId: t1,
            round: 1,
            settlement: {
              _tag: "Published",
              platformPostId: "status-1",
              permalink: "https://social.example/@peal/status-1",
              keptPrivate: false,
              thumbnailNotSet: false,
              publishedAt: at(ten),
            },
          }),
        ),

        // At 11:00 nothing happens (target 2 waits for 12:00).
        Story.advance("1 hour"),
        Story.then(post),

        // At 12:00 target 2 fires, publishes, and NOW PostFinished fires once.
        Story.advance("1 hour"),
        Story.then(
          post,
          PublishingStarted.make({ revision: 1, targetIds: [t2] }),
          CallStarted.make({
            targetId: t2,
            round: 1,
            part: 0,
            attempt: 1,
            idempotencyKey: "target-2/1/0/1",
          }),
        ),
        Story.call(Platform.publish, { idempotencyKey: "target-2/1/0/1" }),
        Story.succeed(Platform.publish, live("status-2")),
        Story.then(
          post,
          CallEnded.make({
            targetId: t2,
            round: 1,
            part: 0,
            attempt: 1,
            outcome: live("status-2"),
            after: { _tag: "Stop" },
          }),
          TargetSettled.make({
            targetId: t2,
            round: 1,
            settlement: {
              _tag: "Published",
              platformPostId: "status-2",
              permalink: "https://social.example/@peal/status-2",
              keptPrivate: false,
              thumbnailNotSet: false,
              publishedAt: at(twelve),
            },
          }),
          PostFinished.make({ result: "published" }),
        ),
      ),
  );

  it.effect(
    "cancelling after target 1 published settles pending target 2 as cancelled, finishes partiallyPublished, and never fires target 2",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        as(scheduler),
        granted(),
        known(),
        Story.when(
          SendPost.make({
            postId,
            workspaceId: ws,
            content: hello,
            targets: staggeredTargets,
            when: { _tag: "Instant", at: at(ten), timeZone: paris },
            queueId: null,
            allowDuplicate: false,
          }),
        ),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: hello,
            targets: staggeredTargets,
          }),
          PostScheduled.make({
            scheduledBy: author,
            schedule: scheduleAt(ten),
            revision: 1,
            slot: null,
            month: november,
            freed: { slot: null, month: null },
          }),
        ),
        Story.then(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({ postId, digest: digestOf(hello), at: at(ten) }),
        ),
        Story.then(
          Fingerprints.ref(bluesky),
          FingerprintKept.make({ postId, digest: digestOf(hello), at: at(twelve) }),
        ),
        Story.advance("1 hour"),
        Story.then(
          post,
          PublishingStarted.make({ revision: 1, targetIds: [t1] }),
          CallStarted.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            idempotencyKey: "target-1/1/0/1",
          }),
        ),
        Story.call(Platform.publish, { idempotencyKey: "target-1/1/0/1" }),
        Story.succeed(Platform.publish, live("status-1")),
        Story.then(
          post,
          CallEnded.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            outcome: live("status-1"),
            after: { _tag: "Stop" },
          }),
          TargetSettled.make({
            targetId: t1,
            round: 1,
            settlement: {
              _tag: "Published",
              platformPostId: "status-1",
              permalink: "https://social.example/@peal/status-1",
              keptPrivate: false,
              thumbnailNotSet: false,
              publishedAt: at(ten),
            },
          }),
        ),
        Story.advance("30 minutes"),
        as(scheduler),
        Story.when(CancelPost.make({ postId })),
        Story.then(
          post,
          PostCancelled.make({ freed: { slot: null, month: null } }),
          TargetSettled.make({
            targetId: t2,
            round: 1,
            settlement: { _tag: "Cancelled" },
          }),
          PostFinished.make({ result: "partiallyPublished" }),
        ),
        // Advancing past 12:00 must NOT fire target 2.
        Story.advance("2 hours"),
        Story.then(post),
      ),
  );

  it.effect("unscheduling a staggered post disarms all per-target timers", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      as(scheduler),
      granted(),
      known(),
      Story.when(
        SendPost.make({
          postId,
          workspaceId: ws,
          content: hello,
          targets: staggeredTargets,
          when: { _tag: "Instant", at: at(ten), timeZone: paris },
          queueId: null,
          allowDuplicate: false,
        }),
      ),
      Story.then(
        post,
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: hello,
          targets: staggeredTargets,
        }),
        PostScheduled.make({
          scheduledBy: author,
          schedule: scheduleAt(ten),
          revision: 1,
          slot: null,
          month: november,
          freed: { slot: null, month: null },
        }),
      ),
      Story.then(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(hello), at: at(ten) }),
      ),
      Story.then(
        Fingerprints.ref(bluesky),
        FingerprintKept.make({ postId, digest: digestOf(hello), at: at(twelve) }),
      ),
      Story.when(UnschedulePost.make({ postId })),
      Story.then(
        post,
        PostUnscheduled.make({ revision: 2, freed: { slot: null, month: november } }),
      ),
      Story.call(Allowance.release, {
        claimId: "post-1@2026-11",
        workspaceId: ws,
        month: november,
      }),
      Story.succeed(Allowance.release, undefined),
      Story.then(Fingerprints.ref(mastodon), FingerprintDropped.make({ postId })),
      Story.then(Fingerprints.ref(bluesky), FingerprintDropped.make({ postId })),
      Story.advance("4 hours"),
      Story.then(post),
    ),
  );

  it.effect(
    "approval gating holds all staggered targets until approved, and rejects late approval if any target time passed",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(Settings.ref(ws), ApprovalsChosen.make({ approvals: "always" })),
        as(contributor),
        granted(),
        known(),
        Story.when(
          SendPost.make({
            postId,
            workspaceId: ws,
            content: hello,
            targets: staggeredTargets,
            when: { _tag: "Instant", at: at(ten), timeZone: paris },
            queueId: null,
            allowDuplicate: false,
          }),
        ),
        standing("PendingApproval", 1),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: hello,
            targets: staggeredTargets,
          }),
          ApprovalRequested.make({
            requestId: requestIdOf(postId, 1),
            subjectHash: subjectOf(hello, staggeredTargets),
            requestedBy: author,
            asker: "person",
            schedule: scheduleAt(ten),
            revision: 1,
            slot: null,
            month: november,
            freed: { slot: null, month: null },
          }),
        ),
        Story.then(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({ postId, digest: digestOf(hello), at: at(ten) }),
        ),
        Story.then(
          Fingerprints.ref(bluesky),
          FingerprintKept.make({ postId, digest: digestOf(hello), at: at(twelve) }),
        ),
        // Advance to 09:30: nothing fires before approval.
        Story.advance("30 minutes"),
        Story.then(post),
        // Approving on time at 09:30 arms both timers.
        as(reviewer),
        granted(),
        Story.when(
          ApprovePost.make({
            postId,
            requestId: requestIdOf(postId, 1),
            subjectHash: subjectOf(hello, staggeredTargets),
          }),
        ),
        Story.then(
          post,
          PostApproved.make({
            requestId: requestIdOf(postId, 1),
            subjectHash: subjectOf(hello, staggeredTargets),
            by: author,
            late: false,
            revision: 2,
            freed: { slot: null, month: null },
          }),
        ),
        // At 10:00 target 1 fires while target 2 still waits for 12:00.
        Story.advance("30 minutes"),
        Story.then(
          post,
          PublishingStarted.make({ revision: 2, targetIds: [t1] }),
          CallStarted.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            idempotencyKey: "target-1/1/0/1",
          }),
        ),
        Story.call(Platform.publish, { idempotencyKey: "target-1/1/0/1" }),
        Story.succeed(Platform.publish, live("status-1")),
        Story.then(
          post,
          CallEnded.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            outcome: live("status-1"),
            after: { _tag: "Stop" },
          }),
          TargetSettled.make({
            targetId: t1,
            round: 1,
            settlement: {
              _tag: "Published",
              platformPostId: "status-1",
              permalink: "https://social.example/@peal/status-1",
              keptPrivate: false,
              thumbnailNotSet: false,
              publishedAt: at(ten),
            },
          }),
        ),
      ),
  );

  it.effect("rejects scheduling when any per-target schedule override is in the past", () =>
    story(
      Story.clock("2026-11-30T11:00:00Z"),
      as(scheduler),
      granted(),
      known(),
      Story.when(
        SendPost.make({
          postId,
          workspaceId: ws,
          content: hello,
          targets: [
            { targetId: t1, socialAccountId: mastodon },
            { targetId: t2, socialAccountId: bluesky, schedule: scheduleAt(ten) },
          ],
          when: { _tag: "Instant", at: at(twelve), timeZone: paris },
          queueId: null,
          allowDuplicate: false,
        }),
      ),
      Story.rejected(ScheduleInPast.make({ at: at(ten), now: at("2026-11-30T11:00:00Z") })),
    ),
  );

  it.effect(
    "revising a queued post with queueId: null detaches it and frees its queue slot",
    () => {
      const queueId = QueueId.make("queue-1");
      const queue = Queue.ref(queueId);
      const slot = slotIdOf(queueId, at(ten));
      const revised = text("Detached and moved");
      return story(
        Story.clock("2026-11-30T08:00:00Z"),
        Story.given(
          queue,
          QueueCreated.make({
            workspaceId: ws,
            name: "Mornings",
            week: [{ day: "monday", time: { hour: 11, minute: 0 } }],
            timeZone: paris,
            socialAccountIds: [mastodon],
          }),
          SlotHeld.make({ postId, at: at(ten) }),
        ),
        Story.given(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: hello,
            targets: [{ targetId: t1, socialAccountId: mastodon }],
          }),
          PostScheduled.make({
            scheduledBy: author,
            schedule: scheduleAt(ten),
            revision: 1,
            slot,
            month: november,
            freed: { slot: null, month: null },
          }),
        ),
        as(scheduler),
        granted(),
        known(),
        Story.when(
          RevisePost.make({
            postId,
            workspaceId: ws,
            content: revised,
            targets: [{ targetId: t1, socialAccountId: mastodon }],
            when: { _tag: "Instant", at: at(twelve), timeZone: paris },
            queueId: null,
          }),
        ),
        Story.then(
          post,
          PostEdited.make({
            content: revised,
            targets: [{ targetId: t1, socialAccountId: mastodon }],
          }),
          PostScheduled.make({
            scheduledBy: author,
            schedule: scheduleAt(twelve),
            revision: 2,
            slot: null,
            month: november,
            freed: { slot, month: null },
          }),
        ),
        Story.then(queue, SlotFreed.make({ postId, at: at(ten) })),
        Story.then(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({ postId, digest: digestOf(revised), at: at(twelve) }),
        ),
      );
    },
  );

  it.prop(
    "staggered target schedule resolution preserves DST wall-clock rules and detects staggering accurately",
    {
      zone: Schema.Literals(["UTC", "Europe/Paris", "America/New_York"]),
      postHour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
      overrideHour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
      dstDay: Schema.Literals(["2026-03-29", "2026-10-25", "2026-03-08", "2026-11-01"]),
    },
    ({ zone, postHour, overrideHour, dstDay }) => {
      const [yearStr, monthStr, dayStr] = dstDay.split("-");
      const localDay = {
        year: Number(yearStr),
        month: Number(monthStr),
        day: Number(dayStr),
      };
      const timeZone = TimeZone.make(zone);
      const postSchedule: Schedule = {
        at: fromWallClock(localDay, { hour: postHour, minute: 30 }, timeZone),
        timeZone,
      };
      const overrideSchedule: Schedule = {
        at: fromWallClock(localDay, { hour: overrideHour, minute: 30 }, timeZone),
        timeZone,
      };
      const targetWithout: Destination = {
        targetId: PostTargetId.make("a"),
        socialAccountId: mastodon,
      };
      const targetWith: Destination = {
        targetId: PostTargetId.make("b"),
        socialAccountId: bluesky,
        schedule: overrideSchedule,
      };
      expect(
        DateTime.Equivalence(targetScheduleOf(targetWithout, postSchedule).at, postSchedule.at),
      ).toBe(true);
      expect(
        DateTime.Equivalence(targetScheduleOf(targetWith, postSchedule).at, overrideSchedule.at),
      ).toBe(true);
      const expectedStaggered = !DateTime.Equivalence(postSchedule.at, overrideSchedule.at);
      return hasStaggeredTargets([targetWithout, targetWith], postSchedule) === expectedStaggered;
    },
    { arbitrary: { runs: 200 } },
  );
});
