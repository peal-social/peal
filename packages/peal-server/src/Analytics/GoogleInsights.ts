import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PostNotFound } from "peal-contract/Errors";
import type { Range } from "peal-domain-analytics/Range";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  type GoogleBusinessPerformanceData,
  type GoogleBusinessSearchKeyword,
  googleDeepInsights,
  type GoogleDeepInsightsReader,
  type YouTubeChannelInsightsData,
  type YouTubeDailyViewRow,
  type YouTubeDemographicsData,
  type YouTubeRetentionPoint,
} from "../Platforms/Google/GoogleDeepInsights.ts";
import { type LiveInsightError, liveInsightsLayer } from "./LiveInsights.ts";

/**
 * Live Google deep-insights service (YouTube Analytics & Google Business Profile),
 * guarded by per-account rate limiting (`RateWindows`) and `SocialAccountGate`.
 */
export class GoogleInsights extends Context.Service<
  GoogleInsights,
  {
    readonly youtubeChannelInsights: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<YouTubeChannelInsightsData, LiveInsightError>;
    readonly youtubeDailyViews: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<ReadonlyArray<YouTubeDailyViewRow>, LiveInsightError>;
    readonly youtubeVideoRetention: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly videoId: string;
      readonly range: Range;
    }) => Effect.Effect<
      { readonly videoId: string; readonly points: ReadonlyArray<YouTubeRetentionPoint> },
      LiveInsightError | PostNotFound
    >;
    readonly youtubeDemographics: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<YouTubeDemographicsData, LiveInsightError>;
    readonly googleBusinessPerformance: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<GoogleBusinessPerformanceData, LiveInsightError>;
    readonly googleBusinessSearchKeywords: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<GoogleBusinessSearchKeyword>, LiveInsightError>;
  }
>()("Peal/Analytics/GoogleInsights") {}

const googleInsightsFromReader = (reader: GoogleDeepInsightsReader) =>
  liveInsightsLayer(GoogleInsights, ({ forPlatform, resolveNativePostId }) => {
    const youtube = forPlatform("youtube");
    const googleBusiness = forPlatform("googleBusiness");
    return {
      youtubeChannelInsights: youtube.withRange((call, range) =>
        reader.youtubeChannelInsights(call, range),
      ),
      youtubeDailyViews: youtube.withRange((call, range) => reader.youtubeDailyViews(call, range)),
      youtubeVideoRetention: ({ workspaceId, socialAccountId, videoId, range }) =>
        Effect.gen(function* () {
          const nativeVideoId = yield* resolveNativePostId(workspaceId, videoId);
          const points = yield* youtube.run({
            workspaceId,
            socialAccountId,
            mapNotFound: () => PostNotFound.make({ postId: videoId }),
            run: (call) => reader.youtubeVideoRetention(call, { videoId: nativeVideoId, range }),
          });
          return { videoId: nativeVideoId, points };
        }),
      youtubeDemographics: youtube.withRange((call, range) =>
        reader.youtubeDemographics(call, range),
      ),
      googleBusinessPerformance: googleBusiness.withRange((call, range) =>
        reader.googleBusinessPerformance(call, range),
      ),
      googleBusinessSearchKeywords: googleBusiness.call(
        (
          call,
          req: {
            readonly workspaceId: WorkspaceId;
            readonly socialAccountId: SocialAccountId;
            readonly range: Range;
            readonly limit: number;
          },
        ) => reader.googleBusinessSearchKeywords(call, { range: req.range, limit: req.limit }),
      ),
    };
  });

export const GoogleInsightsLive = Layer.unwrap(
  Effect.map(googleDeepInsights, googleInsightsFromReader),
);
