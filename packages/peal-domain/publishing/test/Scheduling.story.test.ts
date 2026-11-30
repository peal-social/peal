import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { InvalidTransition } from "../src/Post/InvalidTransition.rejection.ts";
import { PostNotFound } from "../src/Post/PostNotFound.rejection.ts";
import {
  EmptyPart,
  PlanLimitReached,
  PostScheduled,
  ScheduleInPast,
  SchedulePost,
  SlotNeedsTime,
  SlotTaken,
} from "../src/Post/SchedulePost.command.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { PostMissed } from "../src/Post/StartPublishing.command.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { FreeSlot, SlotFreed } from "../src/Queue/FreeSlot.command.ts";
import { Slot } from "../src/Queue/Slot.aggregate.ts";
import { QueueId, slotIdOf } from "../src/Queue/Slot.id.ts";
import { SlotHeld } from "../src/Queue/SlotHeld.event.ts";
import { Month, type When } from "../src/Schedule/Schedule.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  as,
  at,
  contributor,
  created,
  granted,
  hello,
  mastodon,
  november,
  otherWs,
  paris,
  post,
  postId,
  refused,
  scheduleAt,
  scheduled,
  scheduler,
  started,
  story,
  t1,
  ws,
  standing,
} from "./fixtures.ts";

const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });
const schedule = (when: When, queueId: QueueId | null = null) =>
  new SchedulePost({ postId, workspaceId: ws, when, queueId });
const kept = (iso: string, id = postId) =>
  new FingerprintKept({ postId: id, digest: digestOf(hello), at: at(iso) });
const fingerprints = Fingerprints.ref(mastodon);
const queue = QueueId.make("queue-1");
const endsUnconfirmed = (iso: string) =>
  Story.then(
    post,
    new CallEnded({ targetId: t1, round: 1, part: 0, attempt: 1, outcome: { _tag: "Unknown", reason: "noResponse" }, after: { _tag: "Stop" } }),
    new TargetSettled({ targetId: t1, round: 1, settlement: { _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(iso) } }),
    new PostFinished({ result: "unconfirmed" }),
  );

describe("wall-clock times", () => {
  it.effect("a time the clocks skip moves to the moment they jump", () =>
    story(
      Story.clock("2026-03-20T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(Month.make("2026-03")),
      // 02:30 on 29 March 2026 does not exist in Paris: 03:00 CEST, 01:00 UTC.
      Story.when(schedule({ _tag: "WallClock", date: { year: 2026, month: 3, day: 29 }, time: { hour: 2, minute: 30 }, timeZone: paris })),
      Story.then(post, new PostScheduled({ schedule: scheduleAt("2026-03-29T01:00:00Z"), revision: 1, slot: null, month: Month.make("2026-03"), freed: { slot: null, month: null } })),
      Story.then(fingerprints, kept("2026-03-29T01:00:00Z")),
    ),
  );

  it.effect("a time the clocks repeat happens once, the first time", () =>
    story(
      Story.clock("2026-10-20T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(Month.make("2026-10")),
      // 02:30 on 25 October 2026 happens twice in Paris: the first is 00:30 UTC.
      Story.when(schedule({ _tag: "WallClock", date: { year: 2026, month: 10, day: 25 }, time: { hour: 2, minute: 30 }, timeZone: paris })),
      Story.then(post, new PostScheduled({ schedule: scheduleAt("2026-10-25T00:30:00Z"), revision: 1, slot: null, month: Month.make("2026-10"), freed: { slot: null, month: null } })),
      Story.then(fingerprints, kept("2026-10-25T00:30:00Z")),
    ),
  );
});

describe("giving a draft its time", () => {
  it.effect("a time up to a minute ago means now", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T08:59:30Z"))),
      Story.then(post, scheduled("2026-11-30T09:00:00Z"), started()),
      Story.then(fingerprints, kept("2026-11-30T09:00:00Z")),
      Story.then(post, new CallStarted({ targetId: t1, round: 1, part: 0, attempt: 1, idempotencyKey: "target-1/1/0/1" })),
      Story.call(Platform.publish, {}),
      Story.succeed(Platform.publish, { _tag: "Unknown", reason: "noResponse" }),
      endsUnconfirmed("2026-11-30T09:00:00Z"),
    ),
  );

  it.effect("an earlier time is refused", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T08:58:00Z"))),
      Story.rejected(new ScheduleInPast({ at: at("2026-11-30T08:58:00Z"), now: at("2026-11-30T09:00:00Z") })),
      Story.then(post),
    ),
  );

  it.effect("a member who may only write posts may not schedule where no post waits", () =>
    story(
      Story.given(post, created()),
      as(contributor),
      granted(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(new MissingPermission({ permission: "post:schedule" })),
    ),
  );

  it.effect("another workspace's post is not found", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(new SchedulePost({ postId, workspaceId: otherWs, when: instant("2026-11-30T10:00:00Z"), queueId: null })),
      Story.rejected(new PostNotFound({ postId })),
    ),
  );

  it.effect("a part that says nothing is refused, by its place", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created({ parts: [{ text: "First", media: [], delaySeconds: 0 }, { text: "  ", media: [], delaySeconds: 0 }] })),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(new EmptyPart({ part: 2 })),
    ),
  );

  it.effect("a month billing refused is refused, and nothing is recorded", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      refused("monthFull"),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(new PlanLimitReached({ month: november, reason: "monthFull" })),
      refused("overPlan"),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(new PlanLimitReached({ month: november, reason: "overPlan" })),
      Story.then(post),
    ),
  );

  it.effect("a claim for another month than the post's holds no room for it", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-12-01T10:00:00Z"))),
      Story.rejected(new PlanLimitReached({ month: Month.make("2026-12"), reason: "monthFull" })),
    ),
  );

  it.effect("a finished post gets no new time", () =>
    story(
      Story.clock("2026-11-30T13:30:00Z"),
      Story.given(post, created(), scheduled("2026-11-30T12:00:00Z"), new PostMissed({ revision: 1 })),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T14:00:00Z"))),
      Story.rejected(new InvalidTransition({ status: "Finished", action: "schedule" })),
    ),
  );
});

describe("moving a post", () => {
  it.effect("the deadline of the earlier time does nothing, and the post goes out at the new one", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created(), scheduled("2026-11-30T10:00:00Z")),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T11:00:00Z"))),
      Story.then(post, scheduled("2026-11-30T11:00:00Z", 2)),
      Story.then(fingerprints, kept("2026-11-30T11:00:00Z")),
      standing("Scheduled", 2),
      Story.clock("2026-11-30T10:30:00Z"),
      Story.then(post),
      Story.clock("2026-11-30T11:00:00Z"),
      Story.then(post, started(2), new CallStarted({ targetId: t1, round: 1, part: 0, attempt: 1, idempotencyKey: "target-1/1/0/1" })),
      Story.call(Platform.publish, {}),
      Story.succeed(Platform.publish, { _tag: "Unknown", reason: "noResponse" }),
      endsUnconfirmed("2026-11-30T11:00:00Z"),
    ),
  );

  it.effect("moved to another month, the earlier month's claim is given back", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created(), scheduled("2026-11-30T10:00:00Z")),
      as(scheduler),
      granted(Month.make("2026-12")),
      Story.when(schedule(instant("2026-12-02T10:00:00Z"))),
      Story.then(
        post,
        new PostScheduled({
          schedule: scheduleAt("2026-12-02T10:00:00Z"),
          revision: 2,
          slot: null,
          month: Month.make("2026-12"),
          freed: { slot: null, month: november },
        }),
      ),
      Story.call(Allowance.release, { claimId: "post-1@2026-11", workspaceId: ws, month: november }),
      Story.succeed(Allowance.release, undefined),
      Story.then(fingerprints, kept("2026-12-02T10:00:00Z")),
    ),
  );
});

describe("a queue's slots", () => {
  const ten = at("2026-11-30T10:00:00Z");
  const slot = Slot.ref(slotIdOf(queue, ten));
  const other = PostId.make("post-2");

  it.effect("a post takes the slot at its time, with its time, in one decision", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"), queue)),
      Story.then(
        post,
        new PostScheduled({ schedule: scheduleAt("2026-11-30T10:00:00Z"), revision: 1, slot: slot.id, month: november, freed: { slot: null, month: null } }),
      ),
      Story.then(slot, new SlotHeld({ postId })),
      Story.then(fingerprints, kept("2026-11-30T10:00:00Z")),
    ),
  );

  it.effect("a slot another post holds is refused, and neither the post nor the slot changes", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(slot, new SlotHeld({ postId: other })),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"), queue)),
      Story.rejected(new SlotTaken({ slotId: slot.id })),
      Story.then(post),
      Story.then(slot),
    ),
  );

  it.effect("moved off the slot, the post frees it; a slot another post took meanwhile stays its", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(slot, new SlotHeld({ postId })),
      Story.given(
        post,
        created(),
        new PostScheduled({ schedule: scheduleAt("2026-11-30T10:00:00Z"), revision: 1, slot: slot.id, month: november, freed: { slot: null, month: null } }),
      ),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T11:00:00Z"))),
      Story.then(
        post,
        new PostScheduled({ schedule: scheduleAt("2026-11-30T11:00:00Z"), revision: 2, slot: null, month: november, freed: { slot: slot.id, month: null } }),
      ),
      Story.then(slot, new SlotFreed({ postId })),
      Story.then(fingerprints, kept("2026-11-30T11:00:00Z")),
      Story.when(new FreeSlot({ slotId: slot.id, postId: other })),
      Story.then(slot),
    ),
  );

  it.effect("now takes no slot", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(schedule({ _tag: "Now", timeZone: paris }, queue)),
      Story.rejected(new SlotNeedsTime()),
    ),
  );
});

describe("the deadline", () => {
  it.effect("a deadline that fires over an hour late misses the post: nothing is sent late", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.then(post, scheduled("2026-11-30T10:00:00Z")),
      Story.then(fingerprints, kept("2026-11-30T10:00:00Z")),
      Story.clock("2026-11-30T11:30:00Z"),
      Story.then(post, new PostMissed({ revision: 1 })),
      Story.state(post, (state) => {
        const status = state._tag === "Created" ? state.status : undefined;
        assert.strictEqual(status?._tag === "Finished" && status.result, "failed");
        assert.strictEqual(state._tag === "Created" && state.targets[0]?.status._tag, "Failed");
      }),
    ),
  );
});

