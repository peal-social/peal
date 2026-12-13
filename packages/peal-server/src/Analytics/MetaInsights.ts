import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PostNotFound } from "peal-contract/Errors";
import type { Range } from "peal-domain-analytics/Range";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  type AudienceDemographicsData,
  type FacebookPageInsightsData,
  type FacebookPostReactionsData,
  type InstagramAccountInsightsData,
  type InstagramFollowerHistoryData,
  type InstagramOnlineFollowersData,
  metaDeepInsights,
  type MetaDeepInsightsReader,
} from "../Platforms/Meta/MetaDeepInsights.ts";
import { metaSettings } from "../Platforms/Meta/MetaSettings.ts";
import { type LiveInsightError, makeLiveInsightGuard } from "./LiveInsights.ts";

/**
 * Live Meta deep-insights & audience demographics service, guarded by per-account
 * rate limiting (`RateWindows`) and `SocialAccountGate` (`PlatformCalls.withToken`).
 */
export class MetaInsights extends Context.Service<
  MetaInsights,
  {
    readonly instagramAccountInsights: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<InstagramAccountInsightsData, LiveInsightError>;
    readonly instagramDemographics: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly metric: "follower_demographics" | "engaged_audience_demographics";
      readonly timeframe: "this_month" | "last_30_days" | "last_90_days";
    }) => Effect.Effect<AudienceDemographicsData, LiveInsightError>;
    readonly instagramFollowerHistory: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<InstagramFollowerHistoryData, LiveInsightError>;
    readonly instagramOnlineFollowers: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
    }) => Effect.Effect<InstagramOnlineFollowersData, LiveInsightError>;
    readonly facebookPageInsights: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<FacebookPageInsightsData, LiveInsightError>;
    readonly facebookPageDemographics: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
    }) => Effect.Effect<AudienceDemographicsData, LiveInsightError>;
    readonly facebookPostReactions: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly postId: string;
    }) => Effect.Effect<
      FacebookPostReactionsData & { readonly platformPostId: string },
      LiveInsightError | PostNotFound
    >;
  }
>()("Peal/Analytics/MetaInsights") {}

export const metaInsightsFromReader = (reader: MetaDeepInsightsReader) =>
  Layer.effect(
    MetaInsights,
    Effect.gen(function* () {
      const guard = yield* makeLiveInsightGuard;
      const snapshots = yield* Snapshots;
      const context = yield* Effect.context<never>();

      return MetaInsights.of({
        instagramAccountInsights: ({ workspaceId, socialAccountId, range }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "instagram",
            run: (call) => reader.instagramAccountInsights(call, range),
          }),
        instagramDemographics: ({ workspaceId, socialAccountId, metric, timeframe }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "instagram",
            run: (call) => reader.instagramDemographics(call, { metric, timeframe }),
          }),
        instagramFollowerHistory: ({ workspaceId, socialAccountId, range }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "instagram",
            run: (call) => reader.instagramFollowerHistory(call, range),
          }),
        instagramOnlineFollowers: ({ workspaceId, socialAccountId }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "instagram",
            run: (call) => reader.instagramOnlineFollowers(call),
          }),
        facebookPageInsights: ({ workspaceId, socialAccountId, range }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "facebook",
            run: (call) => reader.facebookPageInsights(call, range),
          }),
        facebookPageDemographics: ({ workspaceId, socialAccountId }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "facebook",
            run: (call) => reader.facebookPageDemographics(call),
          }),
        facebookPostReactions: ({ workspaceId, socialAccountId, postId }) =>
          Effect.gen(function* () {
            // Allow either a tracked Peal targetId or a native Facebook page_post_id.
            const tracked = yield* snapshots.post(workspaceId, PostTargetId.make(postId));
            const platformPostId = Option.match(tracked, {
              onNone: () => postId,
              onSome: (history) => history.platformPostId,
            });
            const data = yield* guard({
              workspaceId,
              socialAccountId,
              expectedPlatform: "facebook",
              mapNotFound: () => PostNotFound.make({ postId }),
              run: (call) => reader.facebookPostReactions(call, platformPostId),
            });

            return { platformPostId, ...data };
          }).pipe(Effect.provide(context)),
      });
    }),
  );

export const MetaInsightsLive = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* metaSettings.pipe(Effect.orDie);
    const reader = yield* metaDeepInsights({ meta: settings.meta, hosts: settings.hosts });

    return metaInsightsFromReader(reader);
  }),
);
