import { Story } from "@alchemy.run/domain/Story";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostRefreshed } from "../src/Post/RecordRefresh.command.ts";
import { PostRefreshDue } from "../src/Post/RefreshPost.command.ts";
import { Reader } from "../src/Reader.external.ts";
import { SocialAccountRefreshed } from "../src/SocialAccount/RecordSocialAccountRefresh.command.ts";
import { SocialAccountRefreshDue } from "../src/SocialAccount/RefreshSocialAccount.command.ts";
import {
  ClaimTaken,
  SocialAccountTracked,
  TrackSocialAccount,
} from "../src/SocialAccount/TrackSocialAccount.command.ts";
import {
  a1,
  asked,
  claim1,
  held1,
  metrics,
  p2,
  post1,
  post2,
  socialAccount1,
  t1,
  t2,
  time,
  track,
  tracked,
  ws,
} from "./fixtures.ts";

export const day = (iso: string) => CalendarDay.make(iso);

const refreshDue = (targetId: typeof t1) =>
  PostRefreshDue.make({
    workspaceId: ws,
    socialAccountId: a1,
    platform: "mastodon",
    platformPostId: `status-${targetId}`,
    due: time("2026-11-20T11:00:00Z"),
  });
const counted = PostRefreshed.make({
  due: time("2026-11-20T11:00:00Z"),
  result: "counted",
  next: time("2026-11-20T12:00:00Z"),
});

/** A social account and two of its posts, both read once at 11:00; the social account itself at 10:30. */
export const twoPostsRead = [
  Story.clock("2026-11-20T10:15:00Z"),
  Story.when(
    TrackSocialAccount.make({
      socialAccountId: a1,
      workspaceId: ws,
      platform: "mastodon",
      claim: claim1,
    }),
  ),
  Story.then(
    socialAccount1,
    SocialAccountTracked.make({
      workspaceId: ws,
      platform: "mastodon",
      claim: claim1,
      next: time("2026-11-20T10:30:00Z"),
      from: null,
    }),
  ),
  Story.then(held1, ClaimTaken.make({ socialAccountId: a1 })),
  Story.when(track()),
  Story.then(post1, tracked("2026-11-20T11:00:00Z")),
  Story.when(track({ targetId: t2, postId: p2 })),
  Story.then(post2, tracked("2026-11-20T11:00:00Z", { targetId: t2, postId: p2 })),
  Story.clock("2026-11-20T10:30:00Z"),
  Story.then(
    socialAccount1,
    SocialAccountRefreshDue.make({
      workspaceId: ws,
      platform: "mastodon",
      due: time("2026-11-20T10:30:00Z"),
    }),
  ),
  Story.call(Reader.socialAccount, { socialAccountId: a1, workspaceId: ws, platform: "mastodon" }),
  Story.succeed(Reader.socialAccount, {
    counters: { followers: 120, following: 5, posts: null },
    days: [],
  }),
  Story.then(
    socialAccount1,
    SocialAccountRefreshed.make({
      due: time("2026-11-20T10:30:00Z"),
      result: "counted",
      next: time("2026-11-21T10:30:00Z"),
    }),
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
