import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PostNotFound } from "peal-contract/Errors";
import type { Range } from "peal-domain-analytics/Range";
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
import { type LiveInsightError, liveInsightsLayer } from "./LiveInsights.ts";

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
  liveInsightsLayer(MetaInsights, ({ forPlatform }) => {
    const instagram = forPlatform("instagram");
    const facebook = forPlatform("facebook");
    return {
      instagramAccountInsights: instagram.withRange((call, range) =>
        reader.instagramAccountInsights(call, range),
      ),
      instagramDemographics: ({ workspaceId, socialAccountId, metric, timeframe }) =>
        instagram.run({
          workspaceId,
          socialAccountId,
          run: (call) => reader.instagramDemographics(call, { metric, timeframe }),
        }),
      instagramFollowerHistory: instagram.withRange((call, range) =>
        reader.instagramFollowerHistory(call, range),
      ),
      instagramOnlineFollowers: instagram.withoutArgs((call) =>
        reader.instagramOnlineFollowers(call),
      ),
      facebookPageInsights: facebook.withRange((call, range) =>
        reader.facebookPageInsights(call, range),
      ),
      facebookPageDemographics: facebook.withoutArgs((call) =>
        reader.facebookPageDemographics(call),
      ),
      // Allow either a tracked Peal targetId or a native Facebook page_post_id.
      facebookPostReactions: facebook.withPostId((call, platformPostId) =>
        reader.facebookPostReactions(call, platformPostId),
      ),
    };
  });

export const MetaInsightsLive = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* metaSettings.pipe(Effect.orDie);
    const reader = yield* metaDeepInsights({ meta: settings.meta, hosts: settings.hosts });
    return metaInsightsFromReader(reader);
  }),
);
