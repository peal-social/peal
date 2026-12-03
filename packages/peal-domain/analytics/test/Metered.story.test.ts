import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { PostSnapshots } from "../src/Post/PostSnapshots.query.ts";
import { PostRefreshed } from "../src/Post/RecordRefresh.command.ts";
import { PostRefreshDue } from "../src/Post/RefreshPost.command.ts";
import { Reader } from "../src/Reader.external.ts";
import { SocialAccountRefreshed } from "../src/SocialAccount/RecordSocialAccountRefresh.command.ts";
import { SocialAccountRefreshDue } from "../src/SocialAccount/RefreshSocialAccount.command.ts";
import {
  SocialAccountTracked,
  ClaimTaken,
  TrackSocialAccount,
} from "../src/SocialAccount/TrackSocialAccount.command.ts";
import { NoRoom, ReadsOff, Usage } from "../src/Usage.external.ts";
import {
  a1,
  socialAccount1,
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

// X bills each post and social account a read returns, once a UTC day.
const onX = { platform: "x" as const };
const claim = `ws-1/x:post:status-${t1}@2026-11-20`;
const due = PostRefreshDue.make({
  workspaceId: ws,
  socialAccountId: a1,
  platform: "x",
  platformPostId: `status-${t1}`,
  due: time("2026-11-20T11:00:00Z"),
});
const refreshed = (result: PostRefreshed["result"]) =>
  PostRefreshed.make({
    due: time("2026-11-20T11:00:00Z"),
    result,
    next: time("2026-11-20T12:00:00Z"),
  });

const dueNow = [
  Story.clock("2026-11-20T10:15:00Z"),
  Story.when(track(onX)),
  Story.then(post1, tracked("2026-11-20T11:00:00Z", onX)),
  Story.clock("2026-11-20T11:00:00Z"),
  Story.then(post1, due),
  Story.call(Usage.claim, { claim, workspaceId: ws, kind: "post" }),
] as const;

describe("reads a platform bills", () => {
  it.effect("are claimed before the platform is asked, and kept when it answered", () =>
    story(
      ...dueNow,
      Story.succeed(Usage.claim, { fresh: true }),
      Story.call(Reader.post, asked(onX)),
      Story.succeed(Reader.post, { _tag: "Counted", metrics: metrics(4) }),
      Story.then(post1, refreshed("counted")),
      reader(),
      Story.query(PostSnapshots, { targetId: t1 }, (history) =>
        assert.strictEqual(history.snapshots.length, 1),
      ),
    ),
  );

  it.effect("are given back when the platform returned nothing", () =>
    story(
      ...dueNow,
      Story.succeed(Usage.claim, { fresh: true }),
      Story.call(Reader.post, asked(onX)),
      Story.succeed(Reader.post, { _tag: "Missing" }),
      Story.then(post1, refreshed("missing")),
      Story.call(Usage.giveBack, { claim, workspaceId: ws }),
      Story.succeed(Usage.giveBack, {}),
    ),
  );

  it.effect("a read claimed earlier that day is not given back by a later turn", () =>
    story(
      ...dueNow,
      Story.succeed(Usage.claim, { fresh: false }),
      Story.call(Reader.post, asked(onX)),
      Story.succeed(Reader.post, { _tag: "Failed" }),
      Story.then(post1, refreshed("failed")),
    ),
  );

  it.effect("a spent allowance passes the post over as unpaid, without asking the platform", () =>
    story(
      ...dueNow,
      Story.fail(Usage.claim, NoRoom.make()),
      Story.then(post1, refreshed("unpaid")),
    ),
  );

  it.effect("a workspace that did not turn the platform's reads on is passed over as paused", () =>
    story(
      ...dueNow,
      Story.fail(Usage.claim, ReadsOff.make()),
      Story.then(post1, refreshed("paused")),
    ),
  );

  it.effect("a social account's read is claimed as a social account", () =>
    story(
      Story.clock("2026-11-20T10:15:00Z"),
      Story.when(
        TrackSocialAccount.make({
          socialAccountId: a1,
          workspaceId: ws,
          platform: "x",
          claim: claim1,
        }),
      ),
      Story.then(
        socialAccount1,
        SocialAccountTracked.make({
          workspaceId: ws,
          platform: "x",
          claim: claim1,
          next: time("2026-11-20T10:30:00Z"),
          from: null,
        }),
      ),
      Story.then(held1, ClaimTaken.make({ socialAccountId: a1 })),
      Story.clock("2026-11-20T10:30:00Z"),
      Story.then(
        socialAccount1,
        SocialAccountRefreshDue.make({
          workspaceId: ws,
          platform: "x",
          due: time("2026-11-20T10:30:00Z"),
        }),
      ),
      Story.call(Usage.claim, {
        claim: `ws-1/x:socialAccount:${a1}@2026-11-20`,
        workspaceId: ws,
        kind: "socialAccount",
      }),
      Story.fail(Usage.claim, NoRoom.make()),
      Story.then(
        socialAccount1,
        SocialAccountRefreshed.make({
          due: time("2026-11-20T10:30:00Z"),
          result: "unpaid",
          next: time("2026-11-21T10:30:00Z"),
        }),
      ),
    ),
  );
});
