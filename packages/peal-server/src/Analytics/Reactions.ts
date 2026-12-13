import type * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { Platform } from "peal-domain-analytics/Platform";
import type { ClaimKey } from "peal-domain-analytics/SocialAccount/Claim.id";
import type { LeaveCause } from "peal-domain-analytics/SocialAccount/UntrackSocialAccount.command";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { DisconnectCause } from "peal-domain-social-accounts/Account/DisconnectAccount.command";

// What the server sends analytics when another model announces something,
// each with a command id derived from the event so it applies once. Each
// is what a port of the announcing model calls (see the report: publishing
// and the social accounts model have no such port yet), acting as the
// system: analytics' internal commands carry no session.

const isAnalyticsPlatform = Schema.is(Platform);

/** A target that went live on a platform: what tracking it needs, ids only. */
export interface LiveTarget {
  readonly targetId: PostTargetId;
  readonly postId: PostId;
  readonly workspaceId: WorkspaceId;
  readonly socialAccountId: SocialAccountId;
  readonly platform: string;
  readonly platformPostId: string;
  readonly permalink: string | null;
  readonly publishedAt: DateTime.Utc;
  /** A story's metrics are not read. */
  readonly story: boolean;
}

/** A social account's `AccountDisconnected` cause, as analytics names why it left. */
export const leaveCauseOf = (cause: DisconnectCause): LeaveCause =>
  cause === "member" ? "disconnected" : cause;

const sending = Effect.gen(function* () {
  const analytics = yield* AnalyticsInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"analytics-internal">>();

  return { analytics, context };
});

/** Publishing's `CallEnded` with a live outcome: track the post (`track:<targetId>`). A story, or a site, is not. */
export const trackLive = Effect.fn("Analytics.trackLive")(function* (target: LiveTarget) {
  if (target.story || !isAnalyticsPlatform(target.platform)) return;
  const { analytics, context } = yield* sending;
  yield* analytics
    .TrackPost(
      {
        targetId: target.targetId,
        postId: target.postId,
        workspaceId: target.workspaceId,
        socialAccountId: target.socialAccountId,
        platform: target.platform,
        platformPostId: target.platformPostId,
        permalink: target.permalink,
        publishedAt: target.publishedAt,
        source: "peal",
      },
      { commandId: `track:${target.targetId}` },
    )
    .pipe(Effect.orDie, Effect.provide(context));
});

/** Publishing settled the removal of a live post: it is no longer refreshed (`removed:<targetId>`). */
export const untrackRemoved = Effect.fn("Analytics.untrackRemoved")(function* (
  targetId: PostTargetId,
) {
  const { analytics, context } = yield* sending;
  yield* analytics
    .UntrackPost({ targetId }, { commandId: `removed:${targetId}` })
    .pipe(Effect.orDie, Effect.provide(context));
});

/** The social accounts model's `AccountConnected` on a social platform: track the account (`track:<socialAccountId>`). */
export const trackConnected = Effect.fn("Analytics.trackConnected")(function* (connected: {
  readonly socialAccountId: SocialAccountId;
  readonly workspaceId: WorkspaceId;
  readonly platform: string;
  readonly claim: ClaimKey;
}) {
  if (!isAnalyticsPlatform(connected.platform)) return;
  const { analytics, context } = yield* sending;
  yield* analytics
    .TrackSocialAccount(
      {
        socialAccountId: connected.socialAccountId,
        workspaceId: connected.workspaceId,
        platform: connected.platform,
        claim: connected.claim,
      },
      { commandId: `track:${connected.socialAccountId}` },
    )
    .pipe(Effect.orDie, Effect.provide(context));
});

/** The social accounts model's `AccountDisconnected`: the account leaves (`untrack:<socialAccountId>`). */
export const untrackDisconnected = Effect.fn("Analytics.untrackDisconnected")(function* (
  socialAccountId: SocialAccountId,
  cause: DisconnectCause,
) {
  const { analytics, context } = yield* sending;
  yield* analytics
    .UntrackSocialAccount(
      { socialAccountId, cause: leaveCauseOf(cause) },
      { commandId: `untrack:${socialAccountId}` },
    )
    .pipe(Effect.orDie, Effect.provide(context));
});

/** The workspaces model's erasure: everything analytics kept of it goes (`erase:<workspaceId>`). */
export const eraseWorkspace = Effect.fn("Analytics.eraseWorkspace")(function* (
  workspaceId: WorkspaceId,
) {
  const { analytics, context } = yield* sending;
  yield* analytics
    .EraseWorkspace({ workspaceId }, { commandId: `erase:${workspaceId}` })
    .pipe(Effect.orDie, Effect.provide(context));
});
