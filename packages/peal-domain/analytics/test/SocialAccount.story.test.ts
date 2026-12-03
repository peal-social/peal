import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { SocialAccountMetrics } from "../src/Metrics.ts";
import { PostMoved } from "../src/Post/MovePost.command.ts";
import { PostNotFound, PostSnapshots } from "../src/Post/PostSnapshots.query.ts";
import { PostRefreshed } from "../src/Post/RecordRefresh.command.ts";
import { PostRefreshDue } from "../src/Post/RefreshPost.command.ts";
import { PostUntracked } from "../src/Post/UntrackPost.command.ts";
import { InvalidRange } from "../src/Range.ts";
import { PutOff, Reader, Unreadable } from "../src/Reader.external.ts";
import { SocialAccountHandedOver } from "../src/SocialAccount/HandOverSocialAccount.command.ts";
import { ClaimLeft } from "../src/SocialAccount/LeaveClaim.command.ts";
import { SocialAccountRefreshed } from "../src/SocialAccount/RecordSocialAccountRefresh.command.ts";
import { SocialAccountRefreshDue } from "../src/SocialAccount/RefreshSocialAccount.command.ts";
import {
  SocialAccountNotFound,
  SocialAccountSnapshots,
} from "../src/SocialAccount/SocialAccountSnapshots.query.ts";
import {
  SocialAccountTracked,
  ClaimTaken,
  TrackSocialAccount,
} from "../src/SocialAccount/TrackSocialAccount.command.ts";
import {
  SocialAccountUntracked,
  type LeaveCause,
  UntrackSocialAccount,
} from "../src/SocialAccount/UntrackSocialAccount.command.ts";
import {
  a1,
  a2,
  socialAccount1,
  socialAccount2,
  asked,
  claim1,
  held1,
  metrics,
  post1,
  reader,
  story,
  t1,
  time,
  track,
  tracked,
  ws,
} from "./fixtures.ts";

const trackSocialAccount = (socialAccountId = a1) =>
  TrackSocialAccount.make({
    socialAccountId,
    workspaceId: ws,
    platform: "mastodon",
    claim: claim1,
  });
const socialAccountTracked = (next: string, from: typeof a1 | null = null) =>
  SocialAccountTracked.make({
    workspaceId: ws,
    platform: "mastodon",
    claim: claim1,
    next: time(next),
    from,
  });
const socialAccountDue = (at: string) =>
  SocialAccountRefreshDue.make({ workspaceId: ws, platform: "mastodon", due: time(at) });
const socialAccountRefreshed = (
  at: string,
  result: SocialAccountRefreshed["result"],
  next: string,
) => SocialAccountRefreshed.make({ due: time(at), result, next: time(next) });
const untrack = (cause: LeaveCause = "disconnected") =>
  UntrackSocialAccount.make({ socialAccountId: a1, cause });

const read: SocialAccountMetrics = {
  counters: { followers: 120, following: 5, posts: null },
  days: [{ day: CalendarDay.make("2026-11-19"), views: 300, reach: null }],
};

const asking = { socialAccountId: a1, workspaceId: ws, platform: "mastodon" as const };

/** Social account 1 tracked at 10:15, its slot at minute 30. */
const trackedNow = [
  Story.clock("2026-11-20T10:15:00Z"),
  Story.when(trackSocialAccount()),
  Story.then(socialAccount1, socialAccountTracked("2026-11-20T10:30:00Z")),
  Story.then(held1, ClaimTaken.make({ socialAccountId: a1 })),
] as const;

/** Its first refresh, counted. */
const firstRefresh = [
  Story.clock("2026-11-20T10:30:00Z"),
  Story.then(socialAccount1, socialAccountDue("2026-11-20T10:30:00Z")),
  Story.call(Reader.socialAccount, asking),
  Story.succeed(Reader.socialAccount, read),
  Story.then(
    socialAccount1,
    socialAccountRefreshed("2026-11-20T10:30:00Z", "counted", "2026-11-21T10:30:00Z"),
  ),
] as const;

const range = {
  socialAccountId: a1,
  from: CalendarDay.make("2026-11-19"),
  to: CalendarDay.make("2026-11-20"),
};

describe("tracking a social account", () => {
  it.effect(
    "a connected social account is refreshed on its slot, half an hour off its posts', then daily",
    () =>
      story(
        ...trackedNow,
        ...firstRefresh,
        reader(),
        Story.query(SocialAccountSnapshots, range, (history) => {
          assert.deepStrictEqual(history.counters, read.counters);
          assert.deepStrictEqual(history.days, [
            {
              day: CalendarDay.make("2026-11-19"),
              followers: null,
              following: null,
              posts: null,
              views: 300,
              reach: null,
            },
            {
              day: CalendarDay.make("2026-11-20"),
              followers: 120,
              following: 5,
              posts: null,
              views: null,
              reach: null,
            },
          ]);
        }),
        Story.clock("2026-11-21T10:30:00Z"),
        Story.then(socialAccount1, socialAccountDue("2026-11-21T10:30:00Z")),
        Story.call(Reader.socialAccount, asking),
        Story.succeed(Reader.socialAccount, {
          counters: { followers: 125, following: 5, posts: null },
          days: [],
        }),
        Story.then(
          socialAccount1,
          socialAccountRefreshed("2026-11-21T10:30:00Z", "counted", "2026-11-22T10:30:00Z"),
        ),
        Story.query(
          SocialAccountSnapshots,
          { ...range, to: CalendarDay.make("2026-11-21") },
          (history) =>
            assert.deepStrictEqual(
              history.days.map((day) => day.followers),
              [null, 120, 125],
            ),
        ),
      ),
  );

  it.effect("the same social account announced twice is tracked once", () =>
    story(...trackedNow, Story.when(trackSocialAccount()), Story.then(socialAccount1)),
  );

  it.effect("a refresh that tells nothing keeps no empty day, and waits a day", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(socialAccount1, socialAccountDue("2026-11-20T10:30:00Z")),
      Story.call(Reader.socialAccount, asking),
      Story.succeed(Reader.socialAccount, {
        counters: { followers: null, following: null, posts: null },
        days: [],
      }),
      Story.then(
        socialAccount1,
        socialAccountRefreshed("2026-11-20T10:30:00Z", "empty", "2026-11-21T10:30:00Z"),
      ),
      reader(),
      Story.query(SocialAccountSnapshots, range, { counters: null, days: [] }),
    ),
  );

  it.effect("a refresh the platform puts off is tried an hour later", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(socialAccount1, socialAccountDue("2026-11-20T10:30:00Z")),
      Story.call(Reader.socialAccount, asking),
      Story.fail(Reader.socialAccount, PutOff.make()),
      Story.then(
        socialAccount1,
        socialAccountRefreshed("2026-11-20T10:30:00Z", "putOff", "2026-11-20T11:30:00Z"),
      ),
    ),
  );

  it.effect("a social account Peal reads nothing on is asked again a week later", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(socialAccount1, socialAccountDue("2026-11-20T10:30:00Z")),
      Story.call(Reader.socialAccount, asking),
      Story.fail(Reader.socialAccount, Unreadable.make({ reason: "unsupported" })),
      Story.then(
        socialAccount1,
        socialAccountRefreshed("2026-11-20T10:30:00Z", "unsupported", "2026-11-27T10:30:00Z"),
      ),
    ),
  );

  it.effect(
    "a social account turned off, or found gone before its departure is announced, waits a day",
    () =>
      story(
        ...trackedNow,
        Story.clock("2026-11-20T10:30:00Z"),
        Story.then(socialAccount1, socialAccountDue("2026-11-20T10:30:00Z")),
        Story.call(Reader.socialAccount, asking),
        Story.fail(Reader.socialAccount, Unreadable.make({ reason: "disconnected" })),
        Story.then(
          socialAccount1,
          socialAccountRefreshed("2026-11-20T10:30:00Z", "paused", "2026-11-21T10:30:00Z"),
        ),
      ),
  );

  it.effect("a range that runs backwards is refused", () =>
    story(
      ...trackedNow,
      reader(),
      Story.query(SocialAccountSnapshots, {
        socialAccountId: a1,
        from: CalendarDay.make("2026-11-20"),
        to: CalendarDay.make("2026-11-19"),
      }),
      Story.rejected(InvalidRange.make({ maxDays: 366 })),
    ),
  );
});

describe("a social account that leaves", () => {
  it.effect(
    "is neither refreshed nor reported, and a week later goes with its days and its posts",
    () =>
      story(
        ...trackedNow,
        Story.when(track()),
        Story.then(post1, tracked("2026-11-20T11:00:00Z")),
        ...firstRefresh,
        Story.clock("2026-11-20T10:40:00Z"),
        Story.when(untrack()),
        Story.then(
          socialAccount1,
          SocialAccountUntracked.make({ cause: "disconnected", claim: claim1 }),
        ),
        Story.then(held1, ClaimLeft.make({ socialAccountId: a1, returnable: true })),
        reader(),
        Story.query(SocialAccountSnapshots, range),
        Story.rejected(SocialAccountNotFound.make({ socialAccountId: a1 })),
        // Its post finds the social account gone at its next turn.
        Story.clock("2026-11-20T11:00:00Z"),
        Story.then(
          post1,
          PostRefreshDue.make({
            workspaceId: ws,
            socialAccountId: a1,
            platform: "mastodon",
            platformPostId: `status-${t1}`,
            due: time("2026-11-20T11:00:00Z"),
          }),
        ),
        Story.call(Reader.post, asked()),
        Story.fail(Reader.post, Unreadable.make({ reason: "disconnected" })),
        Story.then(
          post1,
          PostRefreshed.make({
            due: time("2026-11-20T11:00:00Z"),
            result: "disconnected",
            next: null,
          }),
          PostUntracked.make({ reason: "disconnected" }),
        ),
        // Its own deadline finds it gone and records nothing.
        Story.clock("2026-11-21T10:30:00Z"),
        Story.then(socialAccount1),
        Story.query(PostSnapshots, { targetId: t1 }, { untracked: "disconnected" }),
        Story.clock("2026-11-27T10:39:00Z"),
        Story.state(socialAccount1, { _tag: "Left" }),
        Story.clock("2026-11-27T10:40:00Z"),
        Story.state(socialAccount1, { _tag: "Absent" }),
        Story.state(post1, { _tag: "Absent" }),
        Story.query(PostSnapshots, { targetId: t1 }),
        Story.rejected(PostNotFound.make({ targetId: t1 })),
      ),
  );

  it.effect("at the platform's request to delete its data, it goes at once", () =>
    story(
      ...trackedNow,
      ...firstRefresh,
      Story.clock("2026-11-20T10:40:00Z"),
      Story.when(untrack("dataDeletion")),
      // Forgotten at once: the social account and its history are removed in the same breath.
      Story.then(held1, ClaimLeft.make({ socialAccountId: a1, returnable: false })),
      Story.state(socialAccount1, { _tag: "Absent" }),
      reader(),
      Story.query(SocialAccountSnapshots, range),
      Story.rejected(SocialAccountNotFound.make({ socialAccountId: a1 })),
    ),
  );

  it.effect("a social account that left records nothing when told again", () =>
    story(
      ...trackedNow,
      Story.when(untrack()),
      Story.then(
        socialAccount1,
        SocialAccountUntracked.make({ cause: "disconnected", claim: claim1 }),
      ),
      Story.then(held1, ClaimLeft.make({ socialAccountId: a1, returnable: true })),
      Story.when(untrack()),
      Story.then(socialAccount1),
    ),
  );
});

describe("a social account that comes back", () => {
  it.effect(
    "within the week, the new social account takes its metrics and its posts, which are refreshed again",
    () =>
      story(
        ...trackedNow,
        Story.when(track()),
        Story.then(post1, tracked("2026-11-20T11:00:00Z")),
        ...firstRefresh,
        Story.clock("2026-11-20T10:40:00Z"),
        Story.when(untrack()),
        Story.then(
          socialAccount1,
          SocialAccountUntracked.make({ cause: "disconnected", claim: claim1 }),
        ),
        Story.then(held1, ClaimLeft.make({ socialAccountId: a1, returnable: true })),
        Story.clock("2026-11-20T11:00:00Z"),
        Story.then(
          post1,
          PostRefreshDue.make({
            workspaceId: ws,
            socialAccountId: a1,
            platform: "mastodon",
            platformPostId: `status-${t1}`,
            due: time("2026-11-20T11:00:00Z"),
          }),
        ),
        Story.call(Reader.post, asked()),
        Story.fail(Reader.post, Unreadable.make({ reason: "disconnected" })),
        Story.then(
          post1,
          PostRefreshed.make({
            due: time("2026-11-20T11:00:00Z"),
            result: "disconnected",
            next: null,
          }),
          PostUntracked.make({ reason: "disconnected" }),
        ),
        // The next morning the same platform social account is connected again, as social account 2.
        Story.clock("2026-11-21T09:10:00Z"),
        Story.when(trackSocialAccount(a2)),
        Story.then(socialAccount2, socialAccountTracked("2026-11-21T09:30:00Z", a1)),
        Story.then(held1, ClaimTaken.make({ socialAccountId: a2 })),
        Story.then(
          post1,
          PostMoved.make({ socialAccountId: a2, next: time("2026-11-21T10:00:00Z") }),
        ),
        Story.state(socialAccount1, { _tag: "Absent" }),
        reader(),
        Story.query(SocialAccountSnapshots, { ...range, socialAccountId: a2 }, (history) =>
          assert.deepStrictEqual(history.counters, read.counters),
        ),
        Story.query(PostSnapshots, { targetId: t1 }, { socialAccountId: a2 }),
        // Its post is refreshed again, through the new social account.
        Story.clock("2026-11-21T09:30:00Z"),
        Story.then(
          socialAccount2,
          SocialAccountRefreshDue.make({
            workspaceId: ws,
            platform: "mastodon",
            due: time("2026-11-21T09:30:00Z"),
          }),
        ),
        Story.call(Reader.socialAccount, { ...asking, socialAccountId: a2 }),
        Story.fail(Reader.socialAccount, PutOff.make()),
        Story.then(
          socialAccount2,
          SocialAccountRefreshed.make({
            due: time("2026-11-21T09:30:00Z"),
            result: "putOff",
            next: time("2026-11-21T10:30:00Z"),
          }),
        ),
        Story.clock("2026-11-21T10:00:00Z"),
        Story.then(
          post1,
          PostRefreshDue.make({
            workspaceId: ws,
            socialAccountId: a2,
            platform: "mastodon",
            platformPostId: `status-${t1}`,
            due: time("2026-11-21T10:00:00Z"),
          }),
        ),
        Story.call(Reader.post, asked({ socialAccountId: a2 })),
        Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(7) }),
        Story.then(
          post1,
          PostRefreshed.make({
            due: time("2026-11-21T10:00:00Z"),
            result: "counted",
            next: time("2026-11-21T11:00:00Z"),
          }),
        ),
      ),
  );

  it.effect("after the week, the new social account starts afresh", () =>
    story(
      ...trackedNow,
      ...firstRefresh,
      Story.clock("2026-11-20T10:40:00Z"),
      Story.when(untrack()),
      Story.then(
        socialAccount1,
        SocialAccountUntracked.make({ cause: "disconnected", claim: claim1 }),
      ),
      Story.then(held1, ClaimLeft.make({ socialAccountId: a1, returnable: true })),
      Story.clock("2026-11-27T10:40:00Z"),
      Story.state(socialAccount1, { _tag: "Absent" }),
      Story.when(trackSocialAccount(a2)),
      Story.then(socialAccount2, socialAccountTracked("2026-11-27T11:30:00Z")),
      Story.then(held1, ClaimTaken.make({ socialAccountId: a2 })),
      reader(),
      Story.query(
        SocialAccountSnapshots,
        { ...range, socialAccountId: a2 },
        { counters: null, days: [] },
      ),
    ),
  );

  it.effect("a social account handed over once is not handed over again", () =>
    story(
      Story.given(
        socialAccount1,
        socialAccountTracked("2026-11-20T10:30:00Z"),
        SocialAccountHandedOver.make({ to: a2 }),
      ),
      Story.when(untrack()),
      Story.then(socialAccount1),
    ),
  );
});
