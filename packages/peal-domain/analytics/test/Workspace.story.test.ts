import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { SocialAccountNotFound, SocialAccountSnapshots } from "../src/SocialAccount/SocialAccountSnapshots.query.ts";
import { SocialAccountRefreshed } from "../src/SocialAccount/RecordSocialAccountRefresh.command.ts";
import { SocialAccountRefreshDue } from "../src/SocialAccount/RefreshSocialAccount.command.ts";
import { SocialAccountTracked, ClaimTaken, TrackSocialAccount } from "../src/SocialAccount/TrackSocialAccount.command.ts";
import { PostNotFound, PostSnapshots } from "../src/Post/PostSnapshots.query.ts";
import { PostRefreshed } from "../src/Post/RecordRefresh.command.ts";
import { PostRefreshDue, RefreshPost } from "../src/Post/RefreshPost.command.ts";
import { InvalidRange } from "../src/Range.ts";
import { Reader } from "../src/Reader.external.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Summary } from "../src/Workspace/Summary.query.ts";
import {
  a1,
  socialAccount1,
  asked,
  claim1,
  held1,
  metrics,
  p2,
  post1,
  post2,
  reader,
  story,
  t1,
  t2,
  time,
  track,
  tracked,
  workspace,
  ws,
} from "./fixtures.ts";

const day = (iso: string) => CalendarDay.make(iso);

const refreshDue = (targetId: typeof t1) =>
  new PostRefreshDue({
    workspaceId: ws,
    socialAccountId: a1,
    platform: "mastodon",
    platformPostId: `status-${targetId}`,
    due: time("2026-11-20T11:00:00Z"),
  });
const counted = new PostRefreshed({ due: time("2026-11-20T11:00:00Z"), result: "counted", next: time("2026-11-20T12:00:00Z") });

/** A social account and two of its posts, both read once at 11:00; the social account itself at 10:30. */
const twoPostsRead = [
  Story.clock("2026-11-20T10:15:00Z"),
  Story.when(new TrackSocialAccount({ socialAccountId: a1, workspaceId: ws, platform: "mastodon", claim: claim1 })),
  Story.then(
    socialAccount1,
    new SocialAccountTracked({ workspaceId: ws, platform: "mastodon", claim: claim1, next: time("2026-11-20T10:30:00Z"), from: null }),
  ),
  Story.then(held1, new ClaimTaken({ socialAccountId: a1 })),
  Story.when(track()),
  Story.then(post1, tracked("2026-11-20T11:00:00Z")),
  Story.when(track({ targetId: t2, postId: p2 })),
  Story.then(post2, tracked("2026-11-20T11:00:00Z", { targetId: t2, postId: p2 })),
  Story.clock("2026-11-20T10:30:00Z"),
  Story.then(socialAccount1, new SocialAccountRefreshDue({ workspaceId: ws, platform: "mastodon", due: time("2026-11-20T10:30:00Z") })),
  Story.call(Reader.socialAccount, { socialAccountId: a1, workspaceId: ws, platform: "mastodon" }),
  Story.succeed(Reader.socialAccount, { counters: { followers: 120, following: 5, posts: null }, days: [] }),
  Story.then(
    socialAccount1,
    new SocialAccountRefreshed({ due: time("2026-11-20T10:30:00Z"), result: "counted", next: time("2026-11-21T10:30:00Z") }),
  ),
  Story.clock("2026-11-20T11:00:00Z"),
  Story.then(post1, refreshDue(t1)),
  Story.then(post2, refreshDue(t2)),
  Story.call("one", Reader.post, asked()),
  Story.call("two", Reader.post, asked({ targetId: t2 })),
  Story.succeed("one", Reader.post, { _tag: "Counted", metrics: metrics(3, { impressions: 40 }) }),
  Story.succeed("two", Reader.post, { _tag: "Counted", metrics: metrics(5) }),
  Story.then(post1, counted),
  Story.then(post2, counted),
] as const;

describe("the workspace's summary", () => {
  it.effect("sums the latest metrics of the posts published in the range, a count no post gives staying null", () =>
    story(
      ...twoPostsRead,
      reader(),
      Story.query(Summary, { from: day("2026-11-20"), to: day("2026-11-20") }, (summary) => {
        assert.deepStrictEqual(summary.totals, {
          posts: 2,
          likes: 8,
          comments: 2,
          shares: 4,
          quotes: null,
          impressions: 40,
          clicks: null,
          reach: null,
          saves: null,
        });
        assert.deepStrictEqual(
          summary.socialAccounts.map((line) => [line.socialAccountId, line.followers, line.totals.posts]),
          [[a1, 120, 2]],
        );
      }),
      Story.query(Summary, { from: day("2026-11-21"), to: day("2026-11-30") }, (summary) =>
        assert.strictEqual(summary.totals.posts, 0),
      ),
    ),
  );

  it.effect("a range longer than a report covers is refused", () =>
    story(
      reader(),
      Story.query(Summary, { from: day("2025-01-01"), to: day("2026-11-20") }),
      Story.rejected(new InvalidRange({ maxDays: 366 })),
    ),
  );
});

describe("erasing a workspace", () => {
  it.effect("removes its posts, its social accounts and every snapshot, and tracks nothing of it again", () =>
    story(
      ...twoPostsRead,
      Story.when(new EraseWorkspace({ workspaceId: ws })),
      Story.then(workspace, new WorkspaceErased()),
      Story.state(post1, { _tag: "Absent" }),
      Story.state(post2, { _tag: "Absent" }),
      Story.state(socialAccount1, { _tag: "Absent" }),
      reader(),
      Story.query(PostSnapshots, { targetId: t1 }),
      Story.rejected(new PostNotFound({ targetId: t1 })),
      Story.query(SocialAccountSnapshots, { socialAccountId: a1, from: day("2026-11-20"), to: day("2026-11-20") }),
      Story.rejected(new SocialAccountNotFound({ socialAccountId: a1 })),
      // Publishing's late news of a post of the erased workspace tracks nothing.
      Story.when(track()),
      Story.then(post1),
      // Their deadlines find nothing to refresh.
      Story.clock("2026-11-20T12:00:00Z"),
      Story.then(post1),
      Story.when(new EraseWorkspace({ workspaceId: ws })),
      Story.then(workspace),
    ),
  );

  it.effect("a post the erasure missed is removed at its next turn, without a read", () =>
    story(
      Story.given(workspace, new WorkspaceErased()),
      Story.given(post1, tracked("2026-11-20T11:00:00Z")),
      Story.when(new RefreshPost({ targetId: t1, due: time("2026-11-20T11:00:00Z") })),
      Story.state(post1, { _tag: "Absent" }),
    ),
  );
});
