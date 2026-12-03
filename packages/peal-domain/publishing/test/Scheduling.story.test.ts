import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { InvalidTransition } from "../src/Post/InvalidTransition.rejection.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { PostNotFound } from "../src/Post/PostNotFound.rejection.ts";
import {
  EmptyPart,
  PlanLimitReached,
  PostScheduled,
  ScheduleInPast,
  SchedulePost,
} from "../src/Post/SchedulePost.command.ts";
import { PostMissed } from "../src/Post/StartPublishing.command.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { Month, type When } from "../src/Schedule/Schedule.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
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
  known,
  author,
} from "./fixtures.ts";

const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });
const schedule = (when: When) =>
  SchedulePost.make({ postId, workspaceId: ws, when, queueId: null });
const kept = (iso: string, id = postId) =>
  FingerprintKept.make({ postId: id, digest: digestOf(hello), at: at(iso) });
const fingerprints = Fingerprints.ref(mastodon);
const endsUnconfirmed = (iso: string) =>
  Story.then(
    post,
    CallEnded.make({
      targetId: t1,
      round: 1,
      part: 0,
      attempt: 1,
      outcome: { _tag: "Unknown", reason: "noResponse" },
      after: { _tag: "Stop" },
    }),
    TargetSettled.make({
      targetId: t1,
      round: 1,
      settlement: { _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(iso) },
    }),
    PostFinished.make({ result: "unconfirmed" }),
  );

describe("wall-clock times", () => {
  it.effect("a time the clocks skip moves to the moment they jump", () =>
    story(
      Story.clock("2026-03-20T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(Month.make("2026-03")),
      known(),
      // 02:30 on 29 March 2026 does not exist in Paris: 03:00 CEST, 01:00 UTC.
      Story.when(
        schedule({
          _tag: "WallClock",
          date: { year: 2026, month: 3, day: 29 },
          time: { hour: 2, minute: 30 },
          timeZone: paris,
        }),
      ),
      Story.then(
        post,
        PostScheduled.make({
          scheduledBy: author,
          schedule: scheduleAt("2026-03-29T01:00:00Z"),
          revision: 1,
          slot: null,
          month: Month.make("2026-03"),
          freed: { slot: null, month: null },
        }),
      ),
      Story.then(fingerprints, kept("2026-03-29T01:00:00Z")),
    ),
  );

  it.effect("a time the clocks repeat happens once, the first time", () =>
    story(
      Story.clock("2026-10-20T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(Month.make("2026-10")),
      known(),
      // 02:30 on 25 October 2026 happens twice in Paris: the first is 00:30 UTC.
      Story.when(
        schedule({
          _tag: "WallClock",
          date: { year: 2026, month: 10, day: 25 },
          time: { hour: 2, minute: 30 },
          timeZone: paris,
        }),
      ),
      Story.then(
        post,
        PostScheduled.make({
          scheduledBy: author,
          schedule: scheduleAt("2026-10-25T00:30:00Z"),
          revision: 1,
          slot: null,
          month: Month.make("2026-10"),
          freed: { slot: null, month: null },
        }),
      ),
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
      known(),
      Story.when(schedule(instant("2026-11-30T08:59:30Z"))),
      Story.then(post, scheduled("2026-11-30T09:00:00Z"), started()),
      Story.then(fingerprints, kept("2026-11-30T09:00:00Z")),
      Story.then(
        post,
        CallStarted.make({
          targetId: t1,
          round: 1,
          part: 0,
          attempt: 1,
          idempotencyKey: "target-1/1/0/1",
        }),
      ),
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
      known(),
      Story.when(schedule(instant("2026-11-30T08:58:00Z"))),
      Story.rejected(
        ScheduleInPast.make({ at: at("2026-11-30T08:58:00Z"), now: at("2026-11-30T09:00:00Z") }),
      ),
      Story.then(post),
    ),
  );

  it.effect("a member who may only write posts may not schedule where no post waits", () =>
    story(
      Story.given(post, created()),
      as(contributor),
      granted(),
      known(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
    ),
  );

  it.effect("another workspace's post is not found", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(
        SchedulePost.make({
          postId,
          workspaceId: otherWs,
          when: instant("2026-11-30T10:00:00Z"),
          queueId: null,
        }),
      ),
      Story.rejected(PostNotFound.make({ postId })),
    ),
  );

  it.effect("a part that says nothing is refused, by its place", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(
        post,
        created({
          parts: [
            { text: "First", media: [], delaySeconds: 0 },
            { text: "  ", media: [], delaySeconds: 0 },
          ],
        }),
      ),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(EmptyPart.make({ part: 2 })),
    ),
  );

  it.effect("a month billing refused is refused, and nothing is recorded", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      refused("monthFull"),
      known(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(PlanLimitReached.make({ month: november, reason: "monthFull" })),
      refused("overPlan"),
      known(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.rejected(PlanLimitReached.make({ month: november, reason: "overPlan" })),
      Story.then(post),
    ),
  );

  it.effect("a claim for another month than the post's holds no room for it", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(instant("2026-12-01T10:00:00Z"))),
      Story.rejected(PlanLimitReached.make({ month: Month.make("2026-12"), reason: "monthFull" })),
    ),
  );

  it.effect("a finished post gets no new time", () =>
    story(
      Story.clock("2026-11-30T13:30:00Z"),
      Story.given(
        post,
        created(),
        scheduled("2026-11-30T12:00:00Z"),
        PostMissed.make({ revision: 1 }),
      ),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule(instant("2026-11-30T14:00:00Z"))),
      Story.rejected(InvalidTransition.make({ status: "Finished", action: "schedule" })),
    ),
  );
});

describe("moving a post", () => {
  it.effect(
    "the deadline of the earlier time does nothing, and the post goes out at the new one",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, created(), scheduled("2026-11-30T10:00:00Z")),
        as(scheduler),
        granted(),
        known(),
        Story.when(schedule(instant("2026-11-30T11:00:00Z"))),
        Story.then(post, scheduled("2026-11-30T11:00:00Z", 2)),
        Story.then(fingerprints, kept("2026-11-30T11:00:00Z")),
        standing("Scheduled", 2),
        Story.clock("2026-11-30T10:30:00Z"),
        Story.then(post),
        Story.clock("2026-11-30T11:00:00Z"),
        Story.then(
          post,
          started(2),
          CallStarted.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            idempotencyKey: "target-1/1/0/1",
          }),
        ),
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
      known(),
      Story.when(schedule(instant("2026-12-02T10:00:00Z"))),
      Story.then(
        post,
        PostScheduled.make({
          scheduledBy: author,
          schedule: scheduleAt("2026-12-02T10:00:00Z"),
          revision: 2,
          slot: null,
          month: Month.make("2026-12"),
          freed: { slot: null, month: november },
        }),
      ),
      Story.call(Allowance.release, {
        claimId: "post-1@2026-11",
        workspaceId: ws,
        month: november,
      }),
      Story.succeed(Allowance.release, undefined),
      Story.then(fingerprints, kept("2026-12-02T10:00:00Z")),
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
      known(),
      Story.when(schedule(instant("2026-11-30T10:00:00Z"))),
      Story.then(post, scheduled("2026-11-30T10:00:00Z")),
      Story.then(fingerprints, kept("2026-11-30T10:00:00Z")),
      Story.clock("2026-11-30T11:30:00Z"),
      Story.then(post, PostMissed.make({ revision: 1 })),
      Story.state(post, (state) => {
        const status = state._tag === "Created" ? state.status : undefined;
        assert.strictEqual(status?._tag === "Finished" && status.result, "failed");
        assert.strictEqual(state._tag === "Created" && state.targets[0]?.status._tag, "Failed");
      }),
    ),
  );
});
