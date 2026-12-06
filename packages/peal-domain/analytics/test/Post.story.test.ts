import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { MovePost, PostMoved } from "../src/Post/MovePost.command.ts";
import { PostNotFound, PostSnapshots } from "../src/Post/PostSnapshots.query.ts";
import { PostRefreshed, RecordRefresh } from "../src/Post/RecordRefresh.command.ts";
import { PostRefreshDue, RefreshPost } from "../src/Post/RefreshPost.command.ts";
import { PostSettled } from "../src/Post/SettlePost.command.ts";
import { PostRemoved, PostUntracked, UntrackPost } from "../src/Post/UntrackPost.command.ts";
import { PutOff, Reader, Unreadable } from "../src/Reader.external.ts";
import {
  a1,
  a2,
  a3,
  asked,
  metrics,
  otherWs,
  post1,
  post2,
  reader,
  story,
  t1,
  t2,
  time,
  track,
  tracked,
  ws,
} from "./fixtures.ts";

const due = (iso: string) =>
  PostRefreshDue.make({
    workspaceId: ws,
    socialAccountId: a1,
    platform: "mastodon",
    platformPostId: `status-${t1}`,
    due: time(iso),
  });
const refreshed = (at: string, result: PostRefreshed["result"], next: string | null) =>
  PostRefreshed.make({ due: time(at), result, next: next === null ? null : time(next) });

// A post that went live at 10:15 on a social account whose slot is minute 0.
const trackedNow = [
  Story.clock("2026-11-20T10:15:00Z"),
  Story.when(track()),
  Story.then(post1, tracked("2026-11-20T11:00:00Z")),
] as const;

/** The turn due at `at` finds the post missing, and the next is at `next`. */
const missingAt = (at: string, next: string) =>
  [
    Story.clock(at),
    Story.then(post1, due(at)),
    Story.call(Reader.post, asked()),
    Story.succeed(Reader.post, { _tag: "Missing" }),
    Story.then(post1, refreshed(at, "missing", next)),
  ] as const;

describe("tracking a post", () => {
  it.effect(
    "a post that went live is refreshed on its social account's first slot, then every hour",
    () =>
      story(
        ...trackedNow,
        Story.clock("2026-11-20T10:59:00Z"),
        Story.then(post1),
        Story.clock("2026-11-20T11:00:00Z"),
        Story.then(post1, due("2026-11-20T11:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(3) }),
        Story.then(post1, refreshed("2026-11-20T11:00:00Z", "counted", "2026-11-20T12:00:00Z")),
        Story.clock("2026-11-20T12:00:00Z"),
        Story.then(post1, due("2026-11-20T12:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(5, { impressions: 40 }) }),
        Story.then(post1, refreshed("2026-11-20T12:00:00Z", "counted", "2026-11-20T13:00:00Z")),
        reader(),
        Story.query(PostSnapshots, { targetId: t1 }, (history) => {
          assert.deepStrictEqual(history.latest, metrics(5, { impressions: 40 }));
          assert.deepStrictEqual(
            history.snapshots.map((s) => s.metrics.likes),
            [3, 5],
          );
          assert.strictEqual(history.untracked, null);
        }),
      ),
  );

  it.effect("the same post announced twice is tracked once", () =>
    story(...trackedNow, Story.when(track()), Story.then(post1)),
  );

  it.effect("after 48 hours a post is refreshed daily", () =>
    story(
      Story.given(post1, tracked("2026-11-22T09:00:00Z"), due("2026-11-22T09:00:00Z")),
      // 46h45 old: an hour more.
      Story.when(
        RecordRefresh.make({ targetId: t1, due: time("2026-11-22T09:00:00Z"), result: "counted" }),
      ),
      Story.then(post1, refreshed("2026-11-22T09:00:00Z", "counted", "2026-11-22T10:00:00Z")),
      // 47h45 old: still an hour.
      Story.when(
        RecordRefresh.make({ targetId: t1, due: time("2026-11-22T10:00:00Z"), result: "counted" }),
      ),
      Story.then(post1, refreshed("2026-11-22T10:00:00Z", "counted", "2026-11-22T11:00:00Z")),
      // 48h45 old: a day later, on the same slot.
      Story.when(
        RecordRefresh.make({ targetId: t1, due: time("2026-11-22T11:00:00Z"), result: "failed" }),
      ),
      Story.then(post1, refreshed("2026-11-22T11:00:00Z", "failed", "2026-11-23T11:00:00Z")),
    ),
  );

  it.effect(
    "the last refresh falls on the slot after the window ends, and the post is then untracked",
    () =>
      story(
        Story.given(post1, tracked("2026-12-20T10:00:00Z")),
        // The window ends at 10:15 on 20 December; the next slot, 11:00, comes after it.
        Story.when(
          RecordRefresh.make({
            targetId: t1,
            due: time("2026-12-20T10:00:00Z"),
            result: "counted",
          }),
        ),
        Story.then(post1, refreshed("2026-12-20T10:00:00Z", "counted", "2026-12-20T11:00:00Z")),
        Story.when(
          RecordRefresh.make({
            targetId: t1,
            due: time("2026-12-20T11:00:00Z"),
            result: "counted",
          }),
        ),
        Story.then(
          post1,
          refreshed("2026-12-20T11:00:00Z", "counted", null),
          PostUntracked.make({ reason: "window" }),
        ),
      ),
  );

  it.effect(
    "a post the platform no longer shows, three reads in a row, is removed: no longer refreshed, nor tracked again",
    () =>
      story(
        ...trackedNow,
        ...missingAt("2026-11-20T11:00:00Z", "2026-11-20T12:00:00Z"),
        ...missingAt("2026-11-20T12:00:00Z", "2026-11-20T13:00:00Z"),
        Story.clock("2026-11-20T13:00:00Z"),
        Story.then(post1, due("2026-11-20T13:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.succeed(Reader.post, { _tag: "Missing" }),
        Story.then(
          post1,
          refreshed("2026-11-20T13:00:00Z", "missing", null),
          PostUntracked.make({ reason: "removed" }),
        ),
        Story.clock("2026-11-20T14:00:00Z"),
        Story.then(post1),
        Story.when(track(), { commandId: "track:again" }),
        Story.then(post1),
        reader(),
        Story.query(PostSnapshots, { targetId: t1 }, (history) => {
          assert.strictEqual(history.untracked, "removed");
          assert.strictEqual(history.latest, null);
          assert.strictEqual(history.snapshots.length, 0);
        }),
      ),
  );

  it.effect(
    "a post found missing, then shown again, waits for its next turn: only three missing reads in a row remove it",
    () =>
      story(
        ...trackedNow,
        ...missingAt("2026-11-20T11:00:00Z", "2026-11-20T12:00:00Z"),
        ...missingAt("2026-11-20T12:00:00Z", "2026-11-20T13:00:00Z"),
        Story.clock("2026-11-20T13:00:00Z"),
        Story.then(post1, due("2026-11-20T13:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(4) }),
        Story.then(post1, refreshed("2026-11-20T13:00:00Z", "counted", "2026-11-20T14:00:00Z")),
        ...missingAt("2026-11-20T14:00:00Z", "2026-11-20T15:00:00Z"),
        ...missingAt("2026-11-20T15:00:00Z", "2026-11-20T16:00:00Z"),
        Story.state(post1, { _tag: "Tracked", missing: 2 }),
      ),
  );

  it.effect("a put-off refresh is tried an hour later, even in the daily phase", () =>
    story(
      Story.given(post1, tracked("2026-11-25T10:00:00Z")),
      Story.when(
        RecordRefresh.make({ targetId: t1, due: time("2026-11-25T10:00:00Z"), result: "putOff" }),
      ),
      Story.then(post1, refreshed("2026-11-25T10:00:00Z", "putOff", "2026-11-25T11:00:00Z")),
    ),
  );

  it.effect("a platform that puts the read off leaves the post due at the next slot", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, due("2026-11-20T11:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.fail(Reader.post, PutOff.make()),
      Story.then(post1, refreshed("2026-11-20T11:00:00Z", "putOff", "2026-11-20T12:00:00Z")),
      Story.clock("2026-11-20T12:00:00Z"),
      Story.then(post1, due("2026-11-20T12:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.succeed(Reader.post, { _tag: "Failed" }),
      Story.then(post1, refreshed("2026-11-20T12:00:00Z", "failed", "2026-11-20T13:00:00Z")),
    ),
  );

  it.effect("a post still put off a day past its window is untracked without a read", () =>
    story(
      Story.given(post1, tracked("2026-12-21T10:00:00Z")),
      // Window ended at 10:15 on 20 December: a day later is 10:15 on the 21st.
      Story.when(RefreshPost.make({ targetId: t1, due: time("2026-12-21T10:00:00Z") })),
      Story.then(post1, due("2026-12-21T10:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.fail(Reader.post, PutOff.make()),
      Story.then(post1, refreshed("2026-12-21T10:00:00Z", "putOff", "2026-12-21T11:00:00Z")),
      Story.when(RefreshPost.make({ targetId: t1, due: time("2026-12-21T11:00:00Z") })),
      Story.then(post1, PostUntracked.make({ reason: "window" })),
    ),
  );

  it.effect("a post on a platform Peal reads nothing on is untracked at its first turn", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, due("2026-11-20T11:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.fail(Reader.post, Unreadable.make({ reason: "unsupported" })),
      Story.then(
        post1,
        refreshed("2026-11-20T11:00:00Z", "unsupported", null),
        PostUntracked.make({ reason: "unsupported" }),
      ),
      reader(),
      Story.query(PostSnapshots, { targetId: t1 }, { untracked: "unsupported" }),
    ),
  );

  it.effect("a post of a social account that left is untracked as disconnected", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, due("2026-11-20T11:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.fail(Reader.post, Unreadable.make({ reason: "disconnected" })),
      Story.then(
        post1,
        refreshed("2026-11-20T11:00:00Z", "disconnected", null),
        PostUntracked.make({ reason: "disconnected" }),
      ),
    ),
  );

  it.effect("a turned-off social account's post waits for its next turn", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, due("2026-11-20T11:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.fail(Reader.post, Unreadable.make({ reason: "paused" })),
      Story.then(post1, refreshed("2026-11-20T11:00:00Z", "paused", "2026-11-20T12:00:00Z")),
    ),
  );

  it.effect("a late or repeated answer for a turn records nothing", () =>
    story(
      Story.given(
        post1,
        tracked("2026-11-20T11:00:00Z"),
        refreshed("2026-11-20T11:00:00Z", "counted", "2026-11-20T12:00:00Z"),
      ),
      Story.when(
        RecordRefresh.make({ targetId: t1, due: time("2026-11-20T11:00:00Z"), result: "counted" }),
      ),
      Story.then(post1),
      Story.replied({ refreshedAt: time("2026-11-20T11:00:00Z"), removed: false }),
      Story.when(RefreshPost.make({ targetId: t1, due: time("2026-11-20T11:00:00Z") })),
      Story.then(post1),
    ),
  );
});

describe("a post Peal deleted from its platform", () => {
  it.effect("is no longer refreshed, and keeps the metrics it had", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, due("2026-11-20T11:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(3) }),
      Story.then(post1, refreshed("2026-11-20T11:00:00Z", "counted", "2026-11-20T12:00:00Z")),
      Story.when(UntrackPost.make({ targetId: t1 })),
      Story.then(post1, PostUntracked.make({ reason: "removed" })),
      Story.clock("2026-11-20T12:00:00Z"),
      Story.then(post1),
      reader(),
      Story.query(PostSnapshots, { targetId: t1 }, (history) => {
        assert.strictEqual(history.untracked, "removed");
        assert.deepStrictEqual(history.latest, metrics(3));
      }),
    ),
  );

  it.effect("a refresh that finishes after the removal keeps nothing", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, due("2026-11-20T11:00:00Z")),
      Story.call(Reader.post, asked()),
      Story.when(UntrackPost.make({ targetId: t1 })),
      Story.then(post1, PostUntracked.make({ reason: "removed" })),
      Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(9) }),
      Story.then(post1),
      reader(),
      Story.query(PostSnapshots, { targetId: t1 }, (history) => {
        assert.strictEqual(history.latest, null);
        assert.strictEqual(history.snapshots.length, 0);
      }),
    ),
  );

  it.effect("removing it twice records it once", () =>
    story(
      Story.given(
        post1,
        tracked("2026-11-20T11:00:00Z"),
        PostUntracked.make({ reason: "removed" }),
      ),
      Story.when(UntrackPost.make({ targetId: t1 })),
      Story.then(post1),
    ),
  );

  it.effect(
    "removed before it was tracked, it is never tracked: a late announcement of it going live records nothing",
    () =>
      story(
        Story.clock("2026-11-20T10:20:00Z"),
        Story.when(UntrackPost.make({ targetId: t1 })),
        Story.then(post1, PostRemoved.make()),
        Story.when(track()),
        Story.then(post1),
        Story.state(post1, { _tag: "Removed" }),
        // Kept until any window it had is over (a post goes live before it is removed), then dropped.
        Story.clock("2026-12-21T10:19:00Z"),
        Story.state(post1, { _tag: "Removed" }),
        Story.clock("2026-12-21T10:20:00Z"),
        Story.state(post1, { _tag: "Absent" }),
        Story.when(track()),
        Story.then(post1),
      ),
  );

  it.effect(
    "removed once tracked, it stays removed until its window is over: an announcement told again does not track it",
    () =>
      story(
        ...trackedNow,
        Story.clock("2026-11-20T10:30:00Z"),
        Story.when(UntrackPost.make({ targetId: t1 })),
        Story.then(post1, PostUntracked.make({ reason: "removed" })),
        Story.clock("2026-11-22T10:30:00Z"),
        Story.state(post1, { _tag: "Untracked", reason: "removed" }),
        Story.when(track(), { commandId: "track:again" }),
        Story.then(post1),
        Story.clock("2026-12-21T10:30:00Z"),
        Story.state(post1, { _tag: "Absent" }),
        Story.when(track(), { commandId: "track:late" }),
        Story.then(post1),
      ),
  );
});

describe("a post no longer refreshed", () => {
  it.effect(
    "a removed one settles a month and a day later, past its window: it is dropped, and its metrics stay, one snapshot a day",
    () =>
      story(
        ...trackedNow,
        Story.clock("2026-11-20T11:00:00Z"),
        Story.then(post1, due("2026-11-20T11:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(3) }),
        Story.then(post1, refreshed("2026-11-20T11:00:00Z", "counted", "2026-11-20T12:00:00Z")),
        Story.clock("2026-11-20T12:00:00Z"),
        Story.then(post1, due("2026-11-20T12:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(5) }),
        Story.then(post1, refreshed("2026-11-20T12:00:00Z", "counted", "2026-11-20T13:00:00Z")),
        Story.when(UntrackPost.make({ targetId: t1 })),
        Story.then(post1, PostUntracked.make({ reason: "removed" })),
        Story.clock("2026-12-21T11:59:00Z"),
        Story.state(post1, { _tag: "Untracked", reason: "removed" }),
        Story.clock("2026-12-21T12:00:00Z"),
        Story.state(post1, { _tag: "Absent" }),
        reader(),
        Story.query(PostSnapshots, { targetId: t1 }, (history) => {
          assert.strictEqual(history.untracked, "removed");
          assert.deepStrictEqual(history.latest, metrics(5));
          // The day's last snapshot is the one kept.
          assert.deepStrictEqual(
            history.snapshots.map((s) => s.metrics.likes),
            [5],
          );
        }),
      ),
  );

  it.effect(
    "one whose social account left waits a week and a day, for the account to come back",
    () =>
      story(
        ...trackedNow,
        Story.clock("2026-11-20T11:00:00Z"),
        Story.then(post1, due("2026-11-20T11:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.fail(Reader.post, Unreadable.make({ reason: "disconnected" })),
        Story.then(
          post1,
          refreshed("2026-11-20T11:00:00Z", "disconnected", null),
          PostUntracked.make({ reason: "disconnected" }),
        ),
        Story.clock("2026-11-28T10:59:00Z"),
        Story.state(post1, { _tag: "Untracked", reason: "disconnected" }),
        Story.clock("2026-11-28T11:00:00Z"),
        Story.state(post1, { _tag: "Absent" }),
      ),
  );

  it.effect(
    "one whose social account left, then removed, waits for the removal's month and a day, not the week",
    () =>
      story(
        ...trackedNow,
        Story.clock("2026-11-20T11:00:00Z"),
        Story.then(post1, due("2026-11-20T11:00:00Z")),
        Story.call(Reader.post, asked()),
        Story.fail(Reader.post, Unreadable.make({ reason: "disconnected" })),
        Story.then(
          post1,
          refreshed("2026-11-20T11:00:00Z", "disconnected", null),
          PostUntracked.make({ reason: "disconnected" }),
        ),
        Story.clock("2026-11-21T11:00:00Z"),
        Story.when(UntrackPost.make({ targetId: t1 })),
        Story.then(post1, PostUntracked.make({ reason: "removed" })),
        // The week and a day the social account's leaving armed passes: that deadline is no longer the post's.
        Story.clock("2026-11-28T11:00:00Z"),
        Story.state(post1, { _tag: "Untracked", reason: "removed" }),
        Story.clock("2026-12-22T10:59:00Z"),
        Story.state(post1, { _tag: "Untracked", reason: "removed" }),
        Story.clock("2026-12-22T11:00:00Z"),
        Story.state(post1, { _tag: "Absent" }),
      ),
  );

  it.effect("a post told again once its 30 days are over is not tracked again", () =>
    story(
      Story.clock("2026-12-20T10:15:00Z"),
      Story.when(track()),
      Story.then(post1),
      Story.state(post1, { _tag: "Absent" }),
    ),
  );
});

describe("a post whose social account came back as another", () => {
  it.effect("keeps its schedule, moved to the new social account's slot", () =>
    story(
      Story.given(post1, tracked("2026-11-25T10:00:00Z")),
      // acc-27's posts are refreshed at minute 2.
      Story.when(MovePost.make({ targetId: t1, from: a1, socialAccountId: a3 })),
      Story.then(
        post1,
        PostMoved.make({ socialAccountId: a3, next: time("2026-11-25T10:02:00Z") }),
      ),
    ),
  );

  it.effect("one removed, or past its window, moves but is not refreshed again", () =>
    story(
      Story.clock("2026-11-22T09:00:00Z"),
      Story.given(
        post1,
        tracked("2026-11-20T11:00:00Z"),
        PostUntracked.make({ reason: "removed" }),
      ),
      Story.when(MovePost.make({ targetId: t1, from: a1, socialAccountId: a2 })),
      Story.then(post1, PostMoved.make({ socialAccountId: a2, next: null })),
      Story.state(post1, { _tag: "Untracked", reason: "removed", socialAccountId: a2 }),
      Story.given(
        post2,
        tracked("2026-11-20T11:00:00Z", { targetId: t2 }),
        PostUntracked.make({ reason: "window" }),
      ),
      Story.when(MovePost.make({ targetId: t2, from: a1, socialAccountId: a2 })),
      Story.then(post2, PostMoved.make({ socialAccountId: a2, next: null })),
    ),
  );

  it.effect("a move from a social account it is not on records nothing", () =>
    story(
      Story.given(post1, tracked("2026-11-25T10:00:00Z")),
      Story.when(MovePost.make({ targetId: t1, from: a2, socialAccountId: a3 })),
      Story.then(post1),
    ),
  );

  it.effect(
    "a post that has already settled is not resumed by a late MovePost, preventing Settling from dropping a live Tracked post",
    () =>
      story(
        Story.clock("2026-11-28T11:00:00Z"),
        Story.given(
          post1,
          tracked("2026-11-20T11:00:00Z"),
          PostUntracked.make({ reason: "disconnected" }),
          PostSettled.make(),
        ),
        Story.when(MovePost.make({ targetId: t1, from: a1, socialAccountId: a2 })),
        Story.then(post1),
        Story.state(post1, { _tag: "Untracked", reason: "disconnected", settled: true }),
      ),
  );
});

describe("reading a post's metrics", () => {
  it.effect("a member of another workspace finds no such post", () =>
    story(
      ...trackedNow,
      reader(otherWs),
      Story.query(PostSnapshots, { targetId: t1 }),
      Story.rejected(PostNotFound.make({ targetId: t1 })),
    ),
  );

  it.effect("a member without analytics:read is refused", () =>
    story(
      ...trackedNow,
      Story.provide(CurrentActor, member(ws, ["post:read"])),
      Story.query(PostSnapshots, { targetId: t1 }),
      Story.rejected(MissingPermission.make({ permission: "analytics:read" })),
    ),
  );
});
