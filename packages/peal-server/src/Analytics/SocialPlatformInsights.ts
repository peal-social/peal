import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PostNotFound } from "peal-contract/Errors";
import type { Range } from "peal-domain-analytics/Range";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  linkedinDeepInsights,
  type LinkedInDeepInsightsReader,
  type LinkedInFollowerDemographicsData,
  type LinkedInOrganizationInsightsData,
  type LinkedInPostReactionsData,
} from "../Platforms/LinkedIn/LinkedInDeepInsights.ts";
import { linkedinSettings } from "../Platforms/LinkedIn/LinkedInSettings.ts";
import {
  type TikTokAccountInsightsData,
  tiktokDeepInsights,
  type TikTokDeepInsightsReader,
  type TikTokDemographicsData,
} from "../Platforms/TikTok/TikTokDeepInsights.ts";
import { tiktokSettings } from "../Platforms/TikTok/TikTokSettings.ts";
import { type LiveInsightError, liveInsightsLayer } from "./LiveInsights.ts";

/**
 * Live LinkedIn Organization & TikTok deep-insights service, guarded by
 * per-account rate limiting (`RateWindows`) and `SocialAccountGate`.
 */
export class SocialPlatformInsights extends Context.Service<
  SocialPlatformInsights,
  {
    readonly linkedinOrganizationInsights: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<LinkedInOrganizationInsightsData, LiveInsightError>;
    readonly linkedinFollowerDemographics: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
    }) => Effect.Effect<LinkedInFollowerDemographicsData, LiveInsightError>;
    readonly linkedinPostReactions: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly postId: string;
    }) => Effect.Effect<
      LinkedInPostReactionsData & { readonly platformPostId: string },
      LiveInsightError | PostNotFound
    >;
    readonly tiktokAccountInsights: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly range: Range;
    }) => Effect.Effect<TikTokAccountInsightsData, LiveInsightError>;
    readonly tiktokDemographics: (request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
    }) => Effect.Effect<TikTokDemographicsData, LiveInsightError>;
  }
>()("Peal/Analytics/SocialPlatformInsights") {}

export const socialPlatformInsightsFromReaders = (readers: {
  readonly linkedin: LinkedInDeepInsightsReader | null;
  readonly tiktok: TikTokDeepInsightsReader | null;
}) =>
  liveInsightsLayer(SocialPlatformInsights, ({ forPlatform }) => {
    const linkedin = forPlatform("linkedin");
    const tiktok = forPlatform("tiktok");
    return {
      linkedinOrganizationInsights: linkedin.optionalWithRange(
        readers.linkedin,
        (reader, call, range) => reader.organizationInsights(call, range),
      ),
      linkedinFollowerDemographics: linkedin.optionalWithoutArgs(readers.linkedin, (reader, call) =>
        reader.followerDemographics(call),
      ),
      linkedinPostReactions: linkedin.optionalWithPostId(
        readers.linkedin,
        (reader, call, platformPostId) => reader.postReactions(call, platformPostId),
      ),
      tiktokAccountInsights: tiktok.optionalWithRange(readers.tiktok, (reader, call, range) =>
        reader.accountInsights(call, range),
      ),
      tiktokDemographics: tiktok.optionalWithoutArgs(readers.tiktok, (reader, call) =>
        reader.demographics(call),
      ),
    };
  });

export const SocialPlatformInsightsLive = Layer.unwrap(
  Effect.gen(function* () {
    const [liSettings, ttSettings] = yield* Effect.all([
      linkedinSettings.pipe(Effect.orDie),
      tiktokSettings.pipe(Effect.orDie),
    ]);
    const linkedin = liSettings === null ? null : yield* linkedinDeepInsights(liSettings);
    const tiktok = ttSettings === null ? null : yield* tiktokDeepInsights(ttSettings);
    return socialPlatformInsightsFromReaders({ linkedin, tiktok });
  }),
);
