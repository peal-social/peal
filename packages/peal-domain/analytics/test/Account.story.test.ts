import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { AccountHandedOver } from "../src/Account/HandOverAccount.command.ts";
import { AccountNotFound, AccountSnapshots } from "../src/Account/AccountSnapshots.query.ts";
import { ClaimLeft } from "../src/Account/LeaveClaim.command.ts";
import { AccountRefreshed } from "../src/Account/RecordAccountRefresh.command.ts";
import { AccountRefreshDue } from "../src/Account/RefreshAccount.command.ts";
import { AccountTracked, ClaimTaken, TrackAccount } from "../src/Account/TrackAccount.command.ts";
import { AccountUntracked, type LeaveCause, UntrackAccount } from "../src/Account/UntrackAccount.command.ts";
import { InvalidRange } from "../src/Range.ts";
import type { AccountMetrics } from "../src/Metrics.ts";
import { PostMoved } from "../src/Post/MovePost.command.ts";
import { PostRefreshed } from "../src/Post/RecordRefresh.command.ts";
import { PostRefreshDue } from "../src/Post/RefreshPost.command.ts";
import { PostNotFound, PostSnapshots } from "../src/Post/PostSnapshots.query.ts";
import { PostUntracked } from "../src/Post/UntrackPost.command.ts";
import { PutOff, Reader, Unreadable } from "../src/Reader.external.ts";
import {
  a1,
  a2,
  account1,
  account2,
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

const trackAccount = (accountId = a1) => new TrackAccount({ accountId, workspaceId: ws, platform: "mastodon", claim: claim1 });
const accountTracked = (next: string, from: typeof a1 | null = null) =>
  new AccountTracked({ workspaceId: ws, platform: "mastodon", claim: claim1, next: time(next), from });
const accountDue = (at: string) => new AccountRefreshDue({ workspaceId: ws, platform: "mastodon", due: time(at) });
const accountRefreshed = (at: string, result: AccountRefreshed["result"], next: string) =>
  new AccountRefreshed({ due: time(at), result, next: time(next) });
const untrack = (cause: LeaveCause = "disconnected") => new UntrackAccount({ accountId: a1, cause });

const read: AccountMetrics = {
  counters: { followers: 120, following: 5, posts: null },
  days: [{ day: CalendarDay.make("2026-11-19"), views: 300, reach: null }],
};

const asking = { accountId: a1, workspaceId: ws, platform: "mastodon" as const };

/** Account 1 tracked at 10:15, its slot at minute 30. */
const trackedNow = [
  Story.clock("2026-11-20T10:15:00Z"),
  Story.when(trackAccount()),
  Story.then(account1, accountTracked("2026-11-20T10:30:00Z")),
  Story.then(held1, new ClaimTaken({ accountId: a1 })),
] as const;

/** Its first refresh, counted. */
const firstRefresh = [
  Story.clock("2026-11-20T10:30:00Z"),
  Story.then(account1, accountDue("2026-11-20T10:30:00Z")),
  Story.call(Reader.account, asking),
  Story.succeed(Reader.account, read),
  Story.then(account1, accountRefreshed("2026-11-20T10:30:00Z", "counted", "2026-11-21T10:30:00Z")),
] as const;

const range = { accountId: a1, from: CalendarDay.make("2026-11-19"), to: CalendarDay.make("2026-11-20") };

describe("tracking an account", () => {
  it.effect("a connected account is refreshed on its slot, half an hour off its posts', then daily", () =>
    story(
      ...trackedNow,
      ...firstRefresh,
      reader(),
      Story.query(AccountSnapshots, range, (history) => {
        assert.deepStrictEqual(history.counters, read.counters);
        assert.deepStrictEqual(history.days, [
          { day: CalendarDay.make("2026-11-19"), followers: null, following: null, posts: null, views: 300, reach: null },
          { day: CalendarDay.make("2026-11-20"), followers: 120, following: 5, posts: null, views: null, reach: null },
        ]);
      }),
      Story.clock("2026-11-21T10:30:00Z"),
      Story.then(account1, accountDue("2026-11-21T10:30:00Z")),
      Story.call(Reader.account, asking),
      Story.succeed(Reader.account, { counters: { followers: 125, following: 5, posts: null }, days: [] }),
      Story.then(account1, accountRefreshed("2026-11-21T10:30:00Z", "counted", "2026-11-22T10:30:00Z")),
      Story.query(AccountSnapshots, { ...range, to: CalendarDay.make("2026-11-21") }, (history) =>
        assert.deepStrictEqual(
          history.days.map((day) => day.followers),
          [null, 120, 125],
        ),
      ),
    ),
  );

  it.effect("the same account announced twice is tracked once", () =>
    story(...trackedNow, Story.when(trackAccount()), Story.then(account1)),
  );

  it.effect("a refresh that tells nothing keeps no empty day, and waits a day", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(account1, accountDue("2026-11-20T10:30:00Z")),
      Story.call(Reader.account, asking),
      Story.succeed(Reader.account, { counters: { followers: null, following: null, posts: null }, days: [] }),
      Story.then(account1, accountRefreshed("2026-11-20T10:30:00Z", "empty", "2026-11-21T10:30:00Z")),
      reader(),
      Story.query(AccountSnapshots, range, { counters: null, days: [] }),
    ),
  );

  it.effect("a refresh the platform puts off is tried an hour later", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(account1, accountDue("2026-11-20T10:30:00Z")),
      Story.call(Reader.account, asking),
      Story.fail(Reader.account, new PutOff()),
      Story.then(account1, accountRefreshed("2026-11-20T10:30:00Z", "putOff", "2026-11-20T11:30:00Z")),
    ),
  );

  it.effect("an account Peal reads nothing on is asked again a week later", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(account1, accountDue("2026-11-20T10:30:00Z")),
      Story.call(Reader.account, asking),
      Story.fail(Reader.account, new Unreadable({ reason: "unsupported" })),
      Story.then(account1, accountRefreshed("2026-11-20T10:30:00Z", "unsupported", "2026-11-27T10:30:00Z")),
    ),
  );

  it.effect("an account turned off, or found gone before its departure is announced, waits a day", () =>
    story(
      ...trackedNow,
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(account1, accountDue("2026-11-20T10:30:00Z")),
      Story.call(Reader.account, asking),
      Story.fail(Reader.account, new Unreadable({ reason: "disconnected" })),
      Story.then(account1, accountRefreshed("2026-11-20T10:30:00Z", "paused", "2026-11-21T10:30:00Z")),
    ),
  );

  it.effect("a range that runs backwards is refused", () =>
    story(
      ...trackedNow,
      reader(),
      Story.query(AccountSnapshots, { accountId: a1, from: CalendarDay.make("2026-11-20"), to: CalendarDay.make("2026-11-19") }),
      Story.rejected(new InvalidRange({ maxDays: 366 })),
    ),
  );
});

describe("an account that leaves", () => {
  it.effect("is neither refreshed nor reported, and a week later goes with its days and its posts", () =>
    story(
      ...trackedNow,
      Story.when(track()),
      Story.then(post1, tracked("2026-11-20T11:00:00Z")),
      ...firstRefresh,
      Story.clock("2026-11-20T10:40:00Z"),
      Story.when(untrack()),
      Story.then(account1, new AccountUntracked({ cause: "disconnected", claim: claim1 })),
      Story.then(held1, new ClaimLeft({ accountId: a1, returnable: true })),
      reader(),
      Story.query(AccountSnapshots, range),
      Story.rejected(new AccountNotFound({ accountId: a1 })),
      // Its post finds the account gone at its next turn.
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, new PostRefreshDue({ workspaceId: ws, accountId: a1, platform: "mastodon", platformPostId: `status-${t1}`, due: time("2026-11-20T11:00:00Z") })),
      Story.call(Reader.post, asked()),
      Story.fail(Reader.post, new Unreadable({ reason: "disconnected" })),
      Story.then(
        post1,
        new PostRefreshed({ due: time("2026-11-20T11:00:00Z"), result: "disconnected", next: null }),
        new PostUntracked({ reason: "disconnected" }),
      ),
      // Its own deadline finds it gone and records nothing.
      Story.clock("2026-11-21T10:30:00Z"),
      Story.then(account1),
      Story.query(PostSnapshots, { targetId: t1 }, { untracked: "disconnected" }),
      Story.clock("2026-11-27T10:39:00Z"),
      Story.state(account1, { _tag: "Left" }),
      Story.clock("2026-11-27T10:40:00Z"),
      Story.state(account1, { _tag: "Absent" }),
      Story.state(post1, { _tag: "Absent" }),
      Story.query(PostSnapshots, { targetId: t1 }),
      Story.rejected(new PostNotFound({ targetId: t1 })),
    ),
  );

  it.effect("at the platform's request to delete its data, it goes at once", () =>
    story(
      ...trackedNow,
      ...firstRefresh,
      Story.clock("2026-11-20T10:40:00Z"),
      Story.when(untrack("dataDeletion")),
      // Forgotten at once: the account and its history are removed in the same breath.
      Story.then(held1, new ClaimLeft({ accountId: a1, returnable: false })),
      Story.state(account1, { _tag: "Absent" }),
      reader(),
      Story.query(AccountSnapshots, range),
      Story.rejected(new AccountNotFound({ accountId: a1 })),
    ),
  );

  it.effect("an account that left records nothing when told again", () =>
    story(
      ...trackedNow,
      Story.when(untrack()),
      Story.then(account1, new AccountUntracked({ cause: "disconnected", claim: claim1 })),
      Story.then(held1, new ClaimLeft({ accountId: a1, returnable: true })),
      Story.when(untrack()),
      Story.then(account1),
    ),
  );
});

describe("an account that comes back", () => {
  it.effect("within the week, the new account takes its metrics and its posts, which are refreshed again", () =>
    story(
      ...trackedNow,
      Story.when(track()),
      Story.then(post1, tracked("2026-11-20T11:00:00Z")),
      ...firstRefresh,
      Story.clock("2026-11-20T10:40:00Z"),
      Story.when(untrack()),
      Story.then(account1, new AccountUntracked({ cause: "disconnected", claim: claim1 })),
      Story.then(held1, new ClaimLeft({ accountId: a1, returnable: true })),
      Story.clock("2026-11-20T11:00:00Z"),
      Story.then(post1, new PostRefreshDue({ workspaceId: ws, accountId: a1, platform: "mastodon", platformPostId: `status-${t1}`, due: time("2026-11-20T11:00:00Z") })),
      Story.call(Reader.post, asked()),
      Story.fail(Reader.post, new Unreadable({ reason: "disconnected" })),
      Story.then(
        post1,
        new PostRefreshed({ due: time("2026-11-20T11:00:00Z"), result: "disconnected", next: null }),
        new PostUntracked({ reason: "disconnected" }),
      ),
      // The next morning the same platform account is connected again, as account 2.
      Story.clock("2026-11-21T09:10:00Z"),
      Story.when(trackAccount(a2)),
      Story.then(account2, accountTracked("2026-11-21T09:30:00Z", a1)),
      Story.then(held1, new ClaimTaken({ accountId: a2 })),
      Story.then(post1, new PostMoved({ accountId: a2, next: time("2026-11-21T10:00:00Z") })),
      Story.state(account1, { _tag: "Absent" }),
      reader(),
      Story.query(AccountSnapshots, { ...range, accountId: a2 }, (history) =>
        assert.deepStrictEqual(history.counters, read.counters),
      ),
      Story.query(PostSnapshots, { targetId: t1 }, { accountId: a2 }),
      // Its post is refreshed again, through the new account.
      Story.clock("2026-11-21T09:30:00Z"),
      Story.then(account2, new AccountRefreshDue({ workspaceId: ws, platform: "mastodon", due: time("2026-11-21T09:30:00Z") })),
      Story.call(Reader.account, { ...asking, accountId: a2 }),
      Story.fail(Reader.account, new PutOff()),
      Story.then(account2, new AccountRefreshed({ due: time("2026-11-21T09:30:00Z"), result: "putOff", next: time("2026-11-21T10:30:00Z") })),
      Story.clock("2026-11-21T10:00:00Z"),
      Story.then(post1, new PostRefreshDue({ workspaceId: ws, accountId: a2, platform: "mastodon", platformPostId: `status-${t1}`, due: time("2026-11-21T10:00:00Z") })),
      Story.call(Reader.post, asked({ accountId: a2 })),
      Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(7) }),
      Story.then(post1, new PostRefreshed({ due: time("2026-11-21T10:00:00Z"), result: "counted", next: time("2026-11-21T11:00:00Z") })),
    ),
  );

  it.effect("after the week, the new account starts afresh", () =>
    story(
      ...trackedNow,
      ...firstRefresh,
      Story.clock("2026-11-20T10:40:00Z"),
      Story.when(untrack()),
      Story.then(account1, new AccountUntracked({ cause: "disconnected", claim: claim1 })),
      Story.then(held1, new ClaimLeft({ accountId: a1, returnable: true })),
      Story.clock("2026-11-27T10:40:00Z"),
      Story.state(account1, { _tag: "Absent" }),
      Story.when(trackAccount(a2)),
      Story.then(account2, accountTracked("2026-11-27T11:30:00Z")),
      Story.then(held1, new ClaimTaken({ accountId: a2 })),
      reader(),
      Story.query(AccountSnapshots, { ...range, accountId: a2 }, { counters: null, days: [] }),
    ),
  );

  it.effect("an account handed over once is not handed over again", () =>
    story(
      Story.given(account1, accountTracked("2026-11-20T10:30:00Z"), new AccountHandedOver({ to: a2 })),
      Story.when(untrack()),
      Story.then(account1),
    ),
  );
});
