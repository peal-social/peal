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
  type GoogleBusinessPerformanceData,
  type GoogleBusinessSearchKeyword,
  googleDeepInsights,
  type GoogleDeepInsightsReader,
  type YouTubeChannelInsightsData,
  type YouTubeDailyViewRow,
  type YouTubeDemographicsData,
  type YouTubeRetentionPoint,
} from "../Platforms/Google/GoogleDeepInsights.ts";
import { type LiveInsightError, makeLiveInsightGuard } from "./LiveInsights.ts";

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

export const googleInsightsFromReader = (reader: GoogleDeepInsightsReader) =>
  Layer.effect(
    GoogleInsights,
    Effect.gen(function* () {
      const guard = yield* makeLiveInsightGuard;
      const snapshots = yield* Snapshots;
      const context = yield* Effect.context<never>();

      return GoogleInsights.of({
        youtubeChannelInsights: ({ workspaceId, socialAccountId, range }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "youtube",
            run: (call) => reader.youtubeChannelInsights(call, range),
          }),
        youtubeDailyViews: ({ workspaceId, socialAccountId, range }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "youtube",
            run: (call) => reader.youtubeDailyViews(call, range),
          }),
        youtubeVideoRetention: ({ workspaceId, socialAccountId, videoId, range }) =>
          Effect.gen(function* () {
            const tracked = yield* snapshots.post(workspaceId, PostTargetId.make(videoId));
            const nativeVideoId = Option.match(tracked, {
              onNone: () => videoId,
              onSome: (history) => history.platformPostId,
            });
            const points = yield* guard({
              workspaceId,
              socialAccountId,
              expectedPlatform: "youtube",
              mapNotFound: () => PostNotFound.make({ postId: videoId }),
              run: (call) => reader.youtubeVideoRetention(call, { videoId: nativeVideoId, range }),
            });

            return { videoId: nativeVideoId, points };
          }).pipe(Effect.provide(context)),
        youtubeDemographics: ({ workspaceId, socialAccountId, range }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "youtube",
            run: (call) => reader.youtubeDemographics(call, range),
          }),
        googleBusinessPerformance: ({ workspaceId, socialAccountId, range }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "googleBusiness",
            run: (call) => reader.googleBusinessPerformance(call, range),
          }),
        googleBusinessSearchKeywords: ({ workspaceId, socialAccountId, range, limit }) =>
          guard({
            workspaceId,
            socialAccountId,
            expectedPlatform: "googleBusiness",
            run: (call) => reader.googleBusinessSearchKeywords(call, { range, limit }),
          }),
      });
    }),
  );

export const GoogleInsightsLive = Layer.unwrap(
  Effect.map(googleDeepInsights, googleInsightsFromReader),
);
