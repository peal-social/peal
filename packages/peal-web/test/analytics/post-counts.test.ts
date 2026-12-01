import { describe, expect, it } from "@effect/vitest";
import { DateTime, Duration } from "effect";
import type { PostHistory } from "peal-domain-analytics/Snapshots";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { countsStateOf, likelyCharted } from "#analytics/post-counts.ts";
import type { PostMetricsTarget } from "#analytics/post-counts.ts";

// Every case reads at one instant, whatever the machine's clock.
const now = DateTime.makeUnsafe("2026-11-25T12:00:00Z");

const ago = (duration: Duration.Duration) =>
  DateTime.subtractDuration(now, duration);

const target = (
  fields: Partial<PostMetricsTarget> = {}
): PostMetricsTarget => ({
  name: "@alice@mastodon.test on Mastodon",
  platform: "mastodon",
  publishedAt: ago(Duration.days(1)),
  removed: false,
  story: false,
  targetId: "t1",
  ...fields,
});

const metrics = {
  clicks: null,
  comments: 3,
  impressions: null,
  likes: 12,
  quotes: null,
  reach: null,
  saves: null,
  shares: 4,
};

const history = (fields: Partial<PostHistory> = {}): PostHistory => ({
  latest: metrics,
  permalink: null,
  platform: "mastodon",
  platformPostId: "109",
  postId: PostId.make("p1"),
  publishedAt: ago(Duration.days(1)),
  refreshedAt: ago(Duration.hours(1)),
  snapshots: [{ at: ago(Duration.hours(1)), metrics }],
  socialAccountId: SocialAccountId.make("a1"),
  targetId: PostTargetId.make("t1"),
  untracked: null,
  workspaceId: WorkspaceId.make("ws_synthetic"),
  ...fields,
});

const found = (fields: Partial<PostHistory> = {}) =>
  ({ _tag: "found", history: history(fields) }) as const;

const notFound = { _tag: "notFound" } as const;

describe(countsStateOf, () => {
  it("gives the counts once read, in the screens' words, still read", () => {
    expect(countsStateOf(target(), found(), now)).toStrictEqual({
      _tag: "read",
      ended: undefined,
      paused: undefined,
      tracked: {
        lastCollectedAt: ago(Duration.hours(1)),
        latest: {
          clicks: null,
          impressions: null,
          likes: 12,
          quotes: null,
          reach: null,
          replies: 3,
          reposts: 4,
          saves: null,
        },
        snapshots: [
          {
            collectedAt: ago(Duration.hours(1)),
            metrics: {
              clicks: null,
              impressions: null,
              likes: 12,
              quotes: null,
              reach: null,
              replies: 3,
              reposts: 4,
              saves: null,
            },
          },
        ],
      },
    });
  });

  it("says why reads ended, as the model says it", () => {
    const window = countsStateOf(
      target(),
      found({ latest: null, untracked: "window" }),
      now
    );

    const removed = countsStateOf(
      target(),
      found({ latest: null, untracked: "removed" }),
      now
    );

    expect(window).toStrictEqual({ _tag: "ended", reason: "window" });
    expect(removed).toStrictEqual({ _tag: "ended", reason: "removed" });
  });

  it("names a platform the server reads nothing on as uncounted", () => {
    expect(
      countsStateOf(
        target({ platform: "linkedin" }),
        found({ latest: null, untracked: "unsupported" }),
        now
      )
    ).toStrictEqual({ _tag: "uncounted", platform: "linkedin" });
  });

  it("says counts show once read, while analytics follows the post or may still", () => {
    expect(
      countsStateOf(target(), found({ latest: null, snapshots: [] }), now)
    ).toStrictEqual({ _tag: "toCome" });
    expect(
      countsStateOf(
        target({ publishedAt: ago(Duration.minutes(30)) }),
        notFound,
        now
      )
    ).toStrictEqual({ _tag: "toCome" });
  });

  it("says a channel turned off is not read, rather than counts to come", () => {
    expect(
      countsStateOf(
        target({ paused: "disabled", publishedAt: ago(Duration.minutes(30)) }),
        notFound,
        now
      )
    ).toStrictEqual({ _tag: "paused", status: "disabled" });
  });

  it("promises nothing on a post analytics never followed", () => {
    expect(countsStateOf(target(), notFound, now)).toStrictEqual({
      _tag: "none",
    });
    expect(
      countsStateOf(target({ platform: "discord" }), notFound, now)
    ).toStrictEqual({ _tag: "uncounted", platform: "discord" });
    expect(countsStateOf(target({ story: true }), notFound, now)).toStrictEqual(
      { _tag: "story" }
    );
    expect(
      countsStateOf(target({ removed: true }), notFound, now)
    ).toStrictEqual({ _tag: "ended", reason: "removed" });
  });
});

describe(likelyCharted, () => {
  it("expects a chart only for a counted post past its first hours", () => {
    expect(likelyCharted(target(), now)).toBeTruthy();
    expect(
      likelyCharted(target({ publishedAt: ago(Duration.minutes(5)) }), now)
    ).toBeFalsy();
    expect(likelyCharted(target({ platform: "discord" }), now)).toBeFalsy();
  });
});
