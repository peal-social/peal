import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PostNotFound } from "peal-contract/Errors";
import { PlatformUnreachable } from "peal-contract/LookupsGroup";
import type { Range } from "peal-domain-analytics/Range";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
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
import { type LiveInsightError, makeLiveInsightGuard } from "./LiveInsights.ts";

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
  Layer.effect(
    SocialPlatformInsights,
    Effect.gen(function* () {
      const guard = yield* makeLiveInsightGuard;
      const snapshots = yield* Snapshots;
      const context = yield* Effect.context<never>();

      return SocialPlatformInsights.of({
        linkedinOrganizationInsights: ({ workspaceId, socialAccountId, range }) =>
          readers.linkedin === null
            ? Effect.fail(PlatformUnreachable.make({}))
            : guard({
                workspaceId,
                socialAccountId,
                expectedPlatform: "linkedin",
                run: (call) => readers.linkedin!.organizationInsights(call, range),
              }),
        linkedinFollowerDemographics: ({ workspaceId, socialAccountId }) =>
          readers.linkedin === null
            ? Effect.fail(PlatformUnreachable.make({}))
            : guard({
                workspaceId,
                socialAccountId,
                expectedPlatform: "linkedin",
                run: (call) => readers.linkedin!.followerDemographics(call),
              }),
        linkedinPostReactions: ({ workspaceId, socialAccountId, postId }) =>
          readers.linkedin === null
            ? Effect.fail(PlatformUnreachable.make({}))
            : Effect.gen(function* () {
                const tracked = yield* snapshots.post(workspaceId, PostTargetId.make(postId));
                const platformPostId = Option.match(tracked, {
                  onNone: () => postId,
                  onSome: (history) => history.platformPostId,
                });
                const data = yield* guard({
                  workspaceId,
                  socialAccountId,
                  expectedPlatform: "linkedin",
                  mapNotFound: () => PostNotFound.make({ postId }),
                  run: (call) => readers.linkedin!.postReactions(call, platformPostId),
                });

                return { platformPostId, ...data };
              }).pipe(Effect.provide(context)),
        tiktokAccountInsights: ({ workspaceId, socialAccountId, range }) =>
          readers.tiktok === null
            ? Effect.fail(PlatformUnreachable.make({}))
            : guard({
                workspaceId,
                socialAccountId,
                expectedPlatform: "tiktok",
                run: (call) => readers.tiktok!.accountInsights(call, range),
              }),
        tiktokDemographics: ({ workspaceId, socialAccountId }) =>
          readers.tiktok === null
            ? Effect.fail(PlatformUnreachable.make({}))
            : guard({
                workspaceId,
                socialAccountId,
                expectedPlatform: "tiktok",
                run: (call) => readers.tiktok!.demographics(call),
              }),
      });
    }),
  );

export const SocialPlatformInsightsLive = Layer.unwrap(
  Effect.gen(function* () {
    const [liSettings, ttSettings] = yield* Effect.all(
      [linkedinSettings.pipe(Effect.orDie), tiktokSettings.pipe(Effect.orDie)],
      { concurrency: 1 },
    );
    const linkedin = liSettings === null ? null : yield* linkedinDeepInsights(liSettings);
    const tiktok = ttSettings === null ? null : yield* tiktokDeepInsights(ttSettings);

    return socialPlatformInsightsFromReaders({ linkedin, tiktok });
  }),
);
