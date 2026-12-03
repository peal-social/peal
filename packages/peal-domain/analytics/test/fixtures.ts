import { Story } from "@alchemy.run/domain/Story";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Analytics, AnalyticsHandlers } from "../src/Analytics.model.ts";
import { countingOf } from "../src/Counting.ts";
import type { PostMetrics } from "../src/Metrics.ts";
import type { Platform } from "../src/Platform.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { PostTracked, TrackPost } from "../src/Post/TrackPost.command.ts";
import { Reader } from "../src/Reader.external.ts";
import { MemorySnapshots } from "../src/Snapshots.ts";
import { Claim } from "../src/SocialAccount/Claim.aggregate.ts";
import { ClaimKey } from "../src/SocialAccount/Claim.id.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { Usage } from "../src/Usage.external.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";

// Synthetic ids only. `acc-21` and `acc-30` have their posts' slot at
// minute 0 and their own at minute 30; `acc-27` at minutes 2 and 32.
export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const a1 = SocialAccountId.make("acc-21");
export const a2 = SocialAccountId.make("acc-30");
export const a3 = SocialAccountId.make("acc-27");
export const t1 = PostTargetId.make("target-1");
export const t2 = PostTargetId.make("target-2");
export const p1 = PostId.make("post-1");
export const p2 = PostId.make("post-2");
export const claim1 = ClaimKey.make("1".repeat(64));

export const post1 = Post.ref(t1);
export const post2 = Post.ref(t2);
export const socialAccount1 = SocialAccount.ref(a1);
export const socialAccount2 = SocialAccount.ref(a2);
export const socialAccount3 = SocialAccount.ref(a3);
export const held1 = Claim.ref(claim1);
export const workspace = Workspace.ref(ws);

export const time = (iso: string) => DateTime.makeUnsafe(iso);

export const story = Story.make(Analytics, {
  layer: AnalyticsHandlers.pipe(
    Layer.provide(Layer.mergeAll(MemorySnapshots, countingOf(["mastodon", "bluesky"]))),
  ),
  stub: [Reader, Usage],
});

/** A member of `workspace` who reads analytics. */
export const reader = (workspace: string = ws) =>
  Story.provide(CurrentActor, member(workspace, ["analytics:read"]));

export const metrics = (likes: number, over: Partial<PostMetrics> = {}): PostMetrics => ({
  likes,
  comments: 1,
  shares: 2,
  quotes: null,
  impressions: null,
  clicks: null,
  reach: null,
  saves: null,
  views: null,
  ...over,
});

interface Live {
  readonly targetId?: PostTargetId;
  readonly postId?: PostId;
  readonly socialAccountId?: SocialAccountId;
  readonly workspaceId?: WorkspaceId;
  readonly platform?: Platform;
  readonly publishedAt?: string;
}

const liveOf = (over: Live) => ({
  postId: over.postId ?? p1,
  workspaceId: over.workspaceId ?? ws,
  socialAccountId: over.socialAccountId ?? a1,
  platform: over.platform ?? "mastodon",
  platformPostId: `status-${over.targetId ?? t1}`,
  permalink: null,
  publishedAt: time(over.publishedAt ?? "2026-11-20T10:15:00Z"),
  source: "peal" as const,
});

export const track = (over: Live = {}) =>
  TrackPost.make({ targetId: over.targetId ?? t1, ...liveOf(over) });

export const tracked = (next: string, over: Live = {}) =>
  PostTracked.make({ ...liveOf(over), next: time(next) });

/**
 * The time a query reads (`DateTime.now`): the story's clock stamps
 * commands and fires deadlines, while a query reads Effect's `Clock`, which
 * `it.effect` otherwise holds at 1970.
 */
export const readAt = (iso: string) => {
  const millis = Date.parse(iso);
  const nanos = BigInt(millis) * 1_000_000n;
  return Story.provide(Clock.Clock, {
    currentTimeMillisUnsafe: () => millis,
    currentTimeMillis: Effect.succeed(millis),
    currentTimeNanosUnsafe: () => nanos,
    currentTimeNanos: Effect.succeed(nanos),
    monotonicTimeNanosUnsafe: () => nanos,
    monotonicTimeNanos: Effect.succeed(nanos),
    sleep: (duration: Duration.Duration) =>
      Effect.promise(
        () => new Promise<void>((resolve) => setTimeout(resolve, Duration.toMillis(duration))),
      ),
  });
};

/** What `Reader.post` is asked for a post. */
export const asked = (over: Live = {}) => ({
  socialAccountId: over.socialAccountId ?? a1,
  workspaceId: over.workspaceId ?? ws,
  platform: over.platform ?? "mastodon",
  targetId: over.targetId ?? t1,
  platformPostId: `status-${over.targetId ?? t1}`,
});
