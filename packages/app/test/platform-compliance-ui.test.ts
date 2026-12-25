import { assert, describe, it } from "@effect/vitest";
import { socialPlatformMeta } from "@peal/ui/app";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import {
  HydrateWorkspaceCommand,
  LoadBrowserSessionCommand,
  LoadTikTokCreatorInfoCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { AnalyticsView } from "../src/features/analytics/AnalyticsView.ts";
import { AuthScreenView, InviteAcceptView } from "../src/features/auth/AuthViews.ts";
import {
  ComposerView,
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { AppModals } from "../src/features/modals/AppModals.ts";
import { ClientConnectView } from "../src/features/review/ClientConnectView.ts";
import { ExternalReviewView } from "../src/features/review/ExternalReviewView.ts";
import { WorkspaceBillingSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import type {
  SampleConnection,
  SampleMediaAsset,
  SampleOrganicMetric,
} from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({
  Noop: {},
});

const sampleVideo: SampleMediaAsset = {
  altText: "Product launch clip",
  byteSize: 4_000_000,
  contentType: "video/mp4",
  dimensions: "1080×1920",
  durationLabel: "0:30",
  durationMs: 30_000,
  filename: "launch.mp4",
  height: 1920,
  id: "med_vid_1",
  width: 1080,
  zeroRecompression: true,
};

const tiktokConnection: SampleConnection = {
  expiresInDays: 30,
  handle: "@northstar",
  health: "connected",
  id: "soc_tt_1",
  name: "Northstar TikTok",
  platform: "tiktok",
  xAnalyticsOptIn: false,
};

const youtubeConnection: SampleConnection = {
  expiresInDays: 30,
  handle: "@northstar_yt",
  health: "connected",
  id: "soc_yt_1",
  name: "Northstar YouTube",
  platform: "youtube",
  xAnalyticsOptIn: false,
};

describe("Platform compliance UI and branding invariants", () => {
  it("never abbreviates YouTube as YT in socialPlatformMeta", () => {
    assert.strictEqual(socialPlatformMeta.youtube.label, "YouTube");
    // No abbreviations at all: every platform is shown by its full name or its mark.
    for (const meta of Object.values(socialPlatformMeta)) {
      assert.deepStrictEqual(Object.keys(meta), ["label"]);
    }
  });

  it("enforces TikTok Direct Post UX Guidelines (no default privacy, interactions off, branded content vs SELF_ONLY)", () => {
    const baseDraft = {
      ...makeDefaultComposerDraft([tiktokConnection], "UTC", Date.UTC(2026, 11, 23, 12, 0, 0)),
      mediaIds: [sampleVideo.id],
      platforms: ["tiktok" as const],
      text: "Launch video caption",
      tiktokMode: "directPost" as const,
    };

    // Missing explicit audience selection must block Direct Post
    const missingPrivacy = evaluateComposerDraft(baseDraft, [sampleVideo], true, [
      tiktokConnection,
    ]);
    assert.isTrue(missingPrivacy.hasBlockingIssues);
    assert.isTrue(
      missingPrivacy.platformValidations.some((v) =>
        v.issues.some((i) => i.code === "tiktok_privacy_level_required"),
      ),
    );

    // Creator info restrictions (canPost=false, max duration exceeded, disallowed privacy) block Direct Post
    const blockedByCreator = evaluateComposerDraft(
      { ...baseDraft, tiktokOptions: { privacyLevel: "PUBLIC_TO_EVERYONE" } },
      [sampleVideo],
      true,
      [tiktokConnection],
      false,
      false,
      {
        canPost: false,
        commentDisabled: true,
        creatorNickname: "Northstar Creator",
        creatorUsername: "northstar",
        duetDisabled: true,
        maxVideoPostDurationSec: 15,
        privacyLevelOptions: ["SELF_ONLY"],
        stitchDisabled: false,
      },
    );
    assert.isTrue(blockedByCreator.hasBlockingIssues);
    const ttIssueCodes =
      blockedByCreator.platformValidations
        .find((v) => v.platform === "tiktok")
        ?.issues.map((i) => i.code) ?? [];
    assert.include(ttIssueCodes, "tiktok_creator_cannot_post");
    assert.include(ttIssueCodes, "tiktok_privacy_not_allowed");
    assert.include(ttIssueCodes, "tiktok_video_exceeds_creator_duration");

    // Selecting an explicit audience clears the blocker
    const withPrivacy = evaluateComposerDraft(
      { ...baseDraft, tiktokOptions: { privacyLevel: "PUBLIC_TO_EVERYONE" } },
      [sampleVideo],
      true,
      [tiktokConnection],
    );
    assert.isFalse(withPrivacy.hasBlockingIssues);

    // Commercial content enabled without brandOrganic or brandContent must block
    const missingCommercialSubchoice = evaluateComposerDraft(
      {
        ...baseDraft,
        tiktokOptions: {
          commercialContent: true,
          privacyLevel: "PUBLIC_TO_EVERYONE",
        },
      },
      [sampleVideo],
      true,
      [tiktokConnection],
    );
    assert.isTrue(missingCommercialSubchoice.hasBlockingIssues);

    // Branded content paired with SELF_ONLY must block
    const brandedSelfOnly = evaluateComposerDraft(
      {
        ...baseDraft,
        tiktokOptions: {
          brandContent: true,
          commercialContent: true,
          privacyLevel: "SELF_ONLY",
        },
      },
      [sampleVideo],
      true,
      [tiktokConnection],
    );
    assert.isTrue(brandedSelfOnly.hasBlockingIssues);

    // Draft / Inbox Mode does not require Direct Post privacyLevel
    const draftInboxEval = evaluateComposerDraft(
      { ...baseDraft, tiktokMode: "draftInbox" },
      [sampleVideo],
      true,
      [tiktokConnection],
    );
    assert.isFalse(draftInboxEval.hasBlockingIssues);

    // Live mode MUST block Direct Post while creator_info is loading or errored (never silently fall back)
    const liveLoading = evaluateComposerDraft(
      { ...baseDraft, tiktokOptions: { privacyLevel: "PUBLIC_TO_EVERYONE" } },
      [sampleVideo],
      true,
      [tiktokConnection],
      false,
      false,
      null,
      { isLiveMode: true, tiktokCreatorInfoStatus: "loading" },
    );
    assert.isTrue(liveLoading.hasBlockingIssues);
    assert.include(
      liveLoading.platformValidations
        .find((v) => v.platform === "tiktok")
        ?.issues.map((i) => i.code) ?? [],
      "tiktok_creator_info_loading",
    );

    const liveError = evaluateComposerDraft(
      { ...baseDraft, tiktokOptions: { privacyLevel: "PUBLIC_TO_EVERYONE" } },
      [sampleVideo],
      true,
      [tiktokConnection],
      false,
      false,
      null,
      {
        isLiveMode: true,
        tiktokCreatorInfoError: "TikTok API unavailable",
        tiktokCreatorInfoStatus: "error",
      },
    );
    assert.isTrue(liveError.hasBlockingIssues);
    assert.include(
      liveError.platformValidations
        .find((v) => v.platform === "tiktok")
        ?.issues.map((i) => i.code) ?? [],
      "tiktok_creator_info_unavailable",
    );
  });

  it.effect(
    "renders TikTok consent links, YouTube visibility/COPPA controls, YouTube analytics separation, ClientConnect legal links, and gated Auth buttons",
    () =>
      Effect.gen(function* () {
        const draft = {
          ...makeDefaultComposerDraft(
            [tiktokConnection, youtubeConnection],
            "UTC",
            Date.UTC(2026, 11, 23, 12, 0, 0),
          ),
          mediaIds: [sampleVideo.id],
          platforms: ["tiktok" as const, "youtube" as const],
          text: "Cross-platform video launch",
          tiktokMode: "directPost" as const,
          tiktokOptions: {
            brandContent: true,
            commercialContent: true,
            privacyLevel: "PUBLIC_TO_EVERYONE" as const,
          },
        };

        const ComposerProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceComposerProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            ComposerView(h, {
              connections: [tiktokConnection, youtubeConnection],
              draft,
              mediaAssets: [sampleVideo],
              onChangeFirstComment: () => ProbeMessage.Noop(),
              onChangeInstagramFormat: () => ProbeMessage.Noop(),
              onChangeScheduledAt: () => ProbeMessage.Noop(),
              onChangeText: () => ProbeMessage.Noop(),
              onChangeThreadFollowUp: () => ProbeMessage.Noop(),
              onChangeTiktokMode: () => ProbeMessage.Noop(),
              onChangeTiktokOptions: () => ProbeMessage.Noop(),
              onChangeTitle: () => ProbeMessage.Noop(),
              onChangeXOverride: () => ProbeMessage.Noop(),
              onChangeYoutubeOptions: () => ProbeMessage.Noop(),
              onMoveXLinkToReply: ProbeMessage.Noop(),
              onRemoveXLinksForCloud: ProbeMessage.Noop(),
              onSaveDraft: ProbeMessage.Noop(),
              onSchedulePost: ProbeMessage.Noop(),
              onSelectPreviewPlatform: () => ProbeMessage.Noop(),
              onSubmitForReview: ProbeMessage.Noop(),
              onToggleMedia: () => ProbeMessage.Noop(),
              onTogglePlatform: () => ProbeMessage.Noop(),
              onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
              previewPlatform: "tiktok",
              savedNotice: null,
              tiktokCreatorInfo: {
                canPost: true,
                commentDisabled: true,
                creatorNickname: "Northstar Official",
                creatorUsername: "northstar",
                duetDisabled: false,
                maxVideoPostDurationSec: 180,
                privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "FOLLOWER_OF_CREATOR"],
                stitchDisabled: false,
              },
              timeZone: "UTC",
              xLinkPostsBlockedOnCloud: true,
            }),
        });

        const composerHtml = yield* HtmlServer.renderToHtml(ComposerProbe, {});
        assert.include(composerHtml.html, "Posting to TikTok as Northstar Official");
        assert.include(composerHtml.html, "Max video duration: 180s");
        assert.include(composerHtml.html, "Comment (disabled in TikTok)");
        assert.include(composerHtml.html, "TikTok audience (required)");
        assert.include(composerHtml.html, "Paid partnership");
        assert.include(composerHtml.html, "https://www.tiktok.com/legal/bc-policy");
        assert.include(
          composerHtml.html,
          "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en",
        );
        assert.include(composerHtml.html, "Made for kids (COPPA audience setting)");
        // YouTube first comment defaults fail-closed when youtubeFirstCommentEnabled is omitted
        assert.notInclude(composerHtml.html, "composer-first-comment");

        // YouTube-only AnalyticsView hides misleading Impressions 0 / 0% summary chart
        const ytOnlyProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceYtOnlyAnalyticsProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            AnalyticsView(h, {
              activeMetric: "impressions",
              chartRange: "7d",
              csvCopied: false,
              csvPreviewOpen: false,
              hoveredChartIndex: null,
              metrics: [
                {
                  comments: 42,
                  impressions: 0,
                  likes: 350,
                  origin: "peal",
                  platform: "youtube",
                  postId: "post_yt_only",
                  postTitle: "YouTube Only Video",
                  publishedDate: "2026-12-21",
                  shares: 0,
                  views: 12000,
                },
              ],
              onCopyCsv: ProbeMessage.Noop(),
              onHoverChartPoint: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectOriginFilter: () => ProbeMessage.Noop(),
              onToggleCsvPreview: ProbeMessage.Noop(),
              originFilter: "all",
            }),
        });
        const ytOnlyHtml = yield* HtmlServer.renderToHtml(ytOnlyProbe, {});
        assert.include(ytOnlyHtml.html, "YouTube Data API v3");
        assert.notInclude(ytOnlyHtml.html, "YouTube Data API totals");

        // AnalyticsView separates YouTube Data API v3 metrics from non-YouTube totals
        const mixedMetrics: readonly SampleOrganicMetric[] = [
          {
            comments: 10,
            impressions: 5000,
            likes: 200,
            origin: "peal",
            platform: "linkedin",
            postId: "post_li",
            postTitle: "LinkedIn Post",
            publishedDate: "2026-12-20",
            shares: 25,
            views: 0,
          },
          {
            comments: 42,
            impressions: 9000,
            likes: 350,
            origin: "peal",
            platform: "youtube",
            postId: "post_yt",
            postTitle: "YouTube Launch Video",
            publishedDate: "2026-12-21",
            shares: 0,
            views: 12000,
          },
        ];

        const AnalyticsProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceAnalyticsProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            AnalyticsView(h, {
              activeMetric: "impressions",
              chartRange: "7d",
              csvCopied: false,
              csvPreviewOpen: false,
              hoveredChartIndex: null,
              metrics: mixedMetrics,
              onCopyCsv: ProbeMessage.Noop(),
              onHoverChartPoint: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectOriginFilter: () => ProbeMessage.Noop(),
              onToggleCsvPreview: ProbeMessage.Noop(),
              originFilter: "all",
            }),
        });

        const analyticsHtml = yield* HtmlServer.renderToHtml(AnalyticsProbe, {});
        assert.include(analyticsHtml.html, "Organic analytics totals (excl. YouTube)");
        assert.include(analyticsHtml.html, "YouTube Data API v3");
        assert.include(analyticsHtml.html, "Video views");

        // ClientConnectView uses official TikTok label, currency-agnostic caps text, and Cloud-gated legal links
        const ClientConnectProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceClientConnectProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            ClientConnectView(h, {
              allowedAdNetworks: ["meta", "google"],
              allowedPlatforms: ["tiktok", "youtube"],
              connectedPlatforms: [],
              onConnectAdNetwork: () => ProbeMessage.Noop(),
              onConnectPlatform: () => ProbeMessage.Noop(),
              showCloudLegalLinks: true,
              token: "tok_test",
              workspaceName: "Northstar",
            }),
        });

        const connectHtml = yield* HtmlServer.renderToHtml(ClientConnectProbe, {});
        assert.include(connectHtml.html, "Continue with TikTok");
        assert.include(
          connectHtml.html,
          "Connects in read-only mode (0 spend caps in account currency)",
        );
        assert.notInclude(connectHtml.html, "$0 caps");
        assert.include(connectHtml.html, "https://peal.social/legal/terms-of-service");
        assert.include(connectHtml.html, "https://peal.social/legal/privacy-policy");
        assert.include(connectHtml.html, "https://peal.social/legal/data-deletion");
        assert.include(connectHtml.html, "https://www.youtube.com/t/terms");
        assert.include(connectHtml.html, "https://myaccount.google.com/permissions");

        // Self-hosted ClientConnectView omits Peal Cloud legal links while keeping YouTube/Google terms
        const SelfHostedConnectProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceSelfHostedConnectProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            ClientConnectView(h, {
              allowedAdNetworks: ["google"],
              allowedPlatforms: ["youtube"],
              connectedPlatforms: [],
              onConnectAdNetwork: () => ProbeMessage.Noop(),
              onConnectPlatform: () => ProbeMessage.Noop(),
              showCloudLegalLinks: false,
              token: "tok_self_hosted",
              workspaceName: "Northstar Self-Hosted",
            }),
        });

        const selfHostedConnectHtml = yield* HtmlServer.renderToHtml(SelfHostedConnectProbe, {});
        assert.notInclude(selfHostedConnectHtml.html, "https://peal.social/legal/terms-of-service");
        assert.notInclude(selfHostedConnectHtml.html, "https://peal.social/legal/privacy-policy");
        assert.notInclude(selfHostedConnectHtml.html, "https://peal.social/legal/data-deletion");
        assert.include(selfHostedConnectHtml.html, "https://www.youtube.com/t/terms");
        assert.include(selfHostedConnectHtml.html, "https://myaccount.google.com/permissions");

        // AuthScreenView hides unconfigured Google & GitHub providers and omits Cloud terms on self-hosted
        const AuthHiddenProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceAuthHiddenProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            AuthScreenView(h, {
              authEmail: "",
              authError: null,
              authName: "",
              authPassword: "",
              authSamlDomain: "",
              authSubmitting: false,
              githubEnabled: false,
              googleEnabled: false,
              mode: "login",
              onCancelTwoFactor: ProbeMessage.Noop(),
              onChangeEmail: () => ProbeMessage.Noop(),
              onChangeName: () => ProbeMessage.Noop(),
              onChangePassword: () => ProbeMessage.Noop(),
              onChangeSamlDomain: () => ProbeMessage.Noop(),
              onChangeTwoFactorCode: () => ProbeMessage.Noop(),
              onContinueDemo: ProbeMessage.Noop(),
              onNavigateMode: () => ProbeMessage.Noop(),
              onStartSocialAuth: () => ProbeMessage.Noop(),
              onSubmitEmailAuth: ProbeMessage.Noop(),
              onSubmitSamlSso: ProbeMessage.Noop(),
              onSubmitTwoFactor: ProbeMessage.Noop(),
              onToggleTwoFactorBackup: ProbeMessage.Noop(),
              onToggleTwoFactorTrustDevice: ProbeMessage.Noop(),
              showCloudTermsNotice: false,
              twoFactorCode: "",
              twoFactorRequired: false,
              twoFactorTrustDevice: false,
              twoFactorUseBackup: false,
            }),
        });

        const authHiddenHtml = yield* HtmlServer.renderToHtml(AuthHiddenProbe, {});
        assert.notInclude(authHiddenHtml.html, "Sign in with Google");
        assert.notInclude(authHiddenHtml.html, "Sign in with GitHub");
        assert.notInclude(authHiddenHtml.html, "https://peal.social/legal/terms-of-service");
        assert.notInclude(authHiddenHtml.html, "https://peal.social/legal/privacy-policy");

        // AuthScreenView displays Peal Cloud terms notice when showCloudTermsNotice is true
        const AuthCloudTermsProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceAuthCloudTermsProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            AuthScreenView(h, {
              authEmail: "",
              authError: null,
              authName: "",
              authPassword: "",
              authSamlDomain: "",
              authSubmitting: false,
              githubEnabled: false,
              googleEnabled: false,
              mode: "login",
              onCancelTwoFactor: ProbeMessage.Noop(),
              onChangeEmail: () => ProbeMessage.Noop(),
              onChangeName: () => ProbeMessage.Noop(),
              onChangePassword: () => ProbeMessage.Noop(),
              onChangeSamlDomain: () => ProbeMessage.Noop(),
              onChangeTwoFactorCode: () => ProbeMessage.Noop(),
              onContinueDemo: ProbeMessage.Noop(),
              onNavigateMode: () => ProbeMessage.Noop(),
              onStartSocialAuth: () => ProbeMessage.Noop(),
              onSubmitEmailAuth: ProbeMessage.Noop(),
              onSubmitSamlSso: ProbeMessage.Noop(),
              onSubmitTwoFactor: ProbeMessage.Noop(),
              onToggleTwoFactorBackup: ProbeMessage.Noop(),
              onToggleTwoFactorTrustDevice: ProbeMessage.Noop(),
              showCloudTermsNotice: true,
              twoFactorCode: "",
              twoFactorRequired: false,
              twoFactorTrustDevice: false,
              twoFactorUseBackup: false,
            }),
        });

        const authCloudHtml = yield* HtmlServer.renderToHtml(AuthCloudTermsProbe, {});
        assert.include(authCloudHtml.html, "https://peal.social/legal/terms-of-service");
        assert.include(authCloudHtml.html, "https://peal.social/legal/privacy-policy");

        // Billing page renders French statutory online right-of-withdrawal button & modal confirmation
        const demoWorkspace = makeDemoWorkspaceSnapshot().workspaces[0];
        if (demoWorkspace === undefined) {
          throw new Error("Expected demo workspace");
        }
        const paidWorkspace = {
          ...demoWorkspace,
          billingCancelled: true,
          billingEnabled: true,
          planTier: "pro" as const,
        };
        const BillingWithdrawProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceBillingWithdrawProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            WorkspaceBillingSettingsView(h, {
              onChangePlanTier: () => ProbeMessage.Noop(),
              onChangeXBillingMode: () => ProbeMessage.Noop(),
              onOpenCancelPlanModal: ProbeMessage.Noop(),
              onOpenWithdrawModal: ProbeMessage.Noop(),
              onRemovePaymentMethod: ProbeMessage.Noop(),
              serverBillingEnabled: true,
              workspace: paidWorkspace,
            }),
        });
        const billingHtml = yield* HtmlServer.renderToHtml(BillingWithdrawProbe, {});
        assert.include(billingHtml.html, "14-day right of withdrawal");
        assert.include(billingHtml.html, "Withdraw from contract here");
        assert.include(billingHtml.html, "$29/mo excl. tax");
        assert.include(billingHtml.html, "$49/mo excl. tax");
        assert.include(billingHtml.html, "$99/mo excl. tax");
        assert.include(billingHtml.html, "1 Free workspace per person");
        assert.include(billingHtml.html, "https://peal.social/legal/terms-of-service");
        assert.include(billingHtml.html, "https://peal.social/legal/privacy-policy");
        assert.include(billingHtml.html, "https://peal.social/legal/legal-notice");
        assert.include(billingHtml.html, "https://link.com/terms");
        assert.include(billingHtml.html, "Sold through Link, LLC");

        // Self-hosted billing view never renders Peal Cloud pre-contractual legal links
        const SelfHostedBillingProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceSelfHostedBillingProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            WorkspaceBillingSettingsView(h, {
              onChangePlanTier: () => ProbeMessage.Noop(),
              onChangeXBillingMode: () => ProbeMessage.Noop(),
              onOpenCancelPlanModal: ProbeMessage.Noop(),
              onOpenWithdrawModal: ProbeMessage.Noop(),
              onRemovePaymentMethod: ProbeMessage.Noop(),
              serverBillingEnabled: false,
              workspace: { ...paidWorkspace, planTier: "selfHosted" as const },
            }),
        });
        const selfHostedBillingHtml = yield* HtmlServer.renderToHtml(SelfHostedBillingProbe, {});
        assert.notInclude(selfHostedBillingHtml.html, "https://link.com/terms");
        assert.notInclude(selfHostedBillingHtml.html, "https://peal.social/legal/terms-of-service");

        // Scale extra-account callout in Connect Account modal discloses "+ applicable tax"
        const scaleOverLimitWorkspace = {
          ...demoWorkspace,
          connections: Array.from({ length: 100 }, (_, index) => ({
            expiresInDays: 60,
            handle: `@scale_${String(index)}`,
            health: "connected" as const,
            id: `conn_scale_${String(index)}`,
            name: `Account ${String(index)}`,
            platform: "linkedin" as const,
            xAnalyticsOptIn: false,
          })),
          planTier: "scale" as const,
        };
        const ScaleConnectModalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceScaleConnectModalProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              AppModals(h, {
                activeModal: "addConnection",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspacePhrase: "",
                deleteWorkspaceSlugConfirm: "",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspacePhrase: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeUploadFilename: () => ProbeMessage.Noop(),
                onChangeUploadMediaType: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
                onOpenClientConnectPreview: ProbeMessage.Noop(),
                onResetClientConnectLink: ProbeMessage.Noop(),
                onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                onSubmitCreateApiKey: ProbeMessage.Noop(),
                onSubmitCreateWebhook: ProbeMessage.Noop(),
                onSubmitCreateWorkspace: ProbeMessage.Noop(),
                onSubmitInviteMember: ProbeMessage.Noop(),
                onSubmitRegisterOAuthApp: ProbeMessage.Noop(),
                onSubmitUploadMedia: ProbeMessage.Noop(),
                onToggleApiKeyScope: () => ProbeMessage.Noop(),
                onToggleWebhookEvent: () => ProbeMessage.Noop(),
                recoveryCodes: [],
                revealTokenLabel: "",
                revealTokenValue: "",
                uploadAltText: "",
                uploadFilename: "",
                uploadMediaType: "image/png",
                webhookEvents: [],
                webhookUrl: "",
                workspace: scaleOverLimitWorkspace,
              }),
            ),
        });
        const scaleConnectModalHtml = yield* HtmlServer.renderToHtml(ScaleConnectModalProbe, {});
        assert.include(
          scaleConnectModalHtml.html,
          "Each new account adds $1 a month (+ applicable tax)",
        );

        const WithdrawModalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceWithdrawModalProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              AppModals(h, {
                activeModal: "withdrawContract",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspacePhrase: "",
                deleteWorkspaceSlugConfirm: "",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspacePhrase: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeUploadFilename: () => ProbeMessage.Noop(),
                onChangeUploadMediaType: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onChangeWithdrawEmail: () => ProbeMessage.Noop(),
                onChangeWithdrawName: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConfirmWithdrawContract: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
                onOpenClientConnectPreview: ProbeMessage.Noop(),
                onResetClientConnectLink: ProbeMessage.Noop(),
                onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                onSubmitCreateApiKey: ProbeMessage.Noop(),
                onSubmitCreateWebhook: ProbeMessage.Noop(),
                onSubmitCreateWorkspace: ProbeMessage.Noop(),
                onSubmitInviteMember: ProbeMessage.Noop(),
                onSubmitRegisterOAuthApp: ProbeMessage.Noop(),
                onSubmitUploadMedia: ProbeMessage.Noop(),
                onToggleApiKeyScope: () => ProbeMessage.Noop(),
                onToggleWebhookEvent: () => ProbeMessage.Noop(),
                recoveryCodes: [],
                revealTokenLabel: "",
                revealTokenValue: "",
                uploadAltText: "",
                uploadFilename: "",
                uploadMediaType: "image/png",
                webhookEvents: [],
                webhookUrl: "",
                withdrawConsumerEmail: "claire@example.com",
                withdrawConsumerName: "Claire Martin",
                withdrawError: null,
                workspace: paidWorkspace,
              }),
            ),
        });
        const withdrawModalHtml = yield* HtmlServer.renderToHtml(WithdrawModalProbe, {});
        assert.include(withdrawModalHtml.html, "Withdraw from contract");
        assert.include(withdrawModalHtml.html, "Confirm withdrawal");
        assert.include(withdrawModalHtml.html, "Articles L221-18 and L221-21");

        // Art. L215-1-1 cancellation summary modal shows plan tier, termination date, and confirmation email
        const CancelModalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceCancelModalProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              AppModals(h, {
                accountEmail: "claire@example.com",
                activeModal: "cancelPlan",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspacePhrase: "",
                deleteWorkspaceSlugConfirm: "",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspacePhrase: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeUploadFilename: () => ProbeMessage.Noop(),
                onChangeUploadMediaType: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
                onOpenClientConnectPreview: ProbeMessage.Noop(),
                onResetClientConnectLink: ProbeMessage.Noop(),
                onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                onSubmitCreateApiKey: ProbeMessage.Noop(),
                onSubmitCreateWebhook: ProbeMessage.Noop(),
                onSubmitCreateWorkspace: ProbeMessage.Noop(),
                onSubmitInviteMember: ProbeMessage.Noop(),
                onSubmitRegisterOAuthApp: ProbeMessage.Noop(),
                onSubmitUploadMedia: ProbeMessage.Noop(),
                onToggleApiKeyScope: () => ProbeMessage.Noop(),
                onToggleWebhookEvent: () => ProbeMessage.Noop(),
                recoveryCodes: [],
                revealTokenLabel: "",
                revealTokenValue: "",
                uploadAltText: "",
                uploadFilename: "",
                uploadMediaType: "image/png",
                webhookEvents: [],
                webhookUrl: "",
                workspace: { ...paidWorkspace, billingPeriodEnd: "2027-01-15" },
              }),
            ),
        });
        const cancelModalHtml = yield* HtmlServer.renderToHtml(CancelModalProbe, {});
        assert.include(cancelModalHtml.html, "Confirm cancellation");
        assert.include(cancelModalHtml.html, paidWorkspace.name);
        assert.include(cancelModalHtml.html, "Peal Cloud Pro plan");
        assert.include(cancelModalHtml.html, "2027-01-15");
        assert.include(cancelModalHtml.html, "claire@example.com");

        // Delete workspace modal warns when an active paid subscription will terminate immediately without refund
        const makeDeleteWsProbe = (ws: typeof demoWorkspace) =>
          Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: "ComplianceDeleteWsModalProbe",
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              h.div.children(
                AppModals(h, {
                  activeModal: "deleteWorkspace",
                  apiKeyName: "",
                  apiKeyPreset: "all",
                  apiKeyScopes: [],
                  copiedFieldId: null,
                  deleteAccountConfirm: "",
                  deleteWorkspacePhrase: "",
                  deleteWorkspaceSlugConfirm: "",
                  inviteEmail: "",
                  inviteRole: "editor",
                  newWorkspaceName: "",
                  newWorkspaceSlug: "",
                  oauthAppName: "",
                  oauthRedirectUri: "",
                  onChangeApiKeyName: () => ProbeMessage.Noop(),
                  onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                  onChangeDeleteWorkspacePhrase: () => ProbeMessage.Noop(),
                  onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                  onChangeInviteEmail: () => ProbeMessage.Noop(),
                  onChangeInviteRole: () => ProbeMessage.Noop(),
                  onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                  onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                  onChangeOAuthAppName: () => ProbeMessage.Noop(),
                  onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                  onChangeUploadAltText: () => ProbeMessage.Noop(),
                  onChangeUploadFilename: () => ProbeMessage.Noop(),
                  onChangeUploadMediaType: () => ProbeMessage.Noop(),
                  onChangeWebhookUrl: () => ProbeMessage.Noop(),
                  onClose: ProbeMessage.Noop(),
                  onConfirmCancelPlan: ProbeMessage.Noop(),
                  onConfirmDeleteAccount: ProbeMessage.Noop(),
                  onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                  onConnectPlatform: () => ProbeMessage.Noop(),
                  onCopyValue: () => ProbeMessage.Noop(),
                  onOpenClientConnectPreview: ProbeMessage.Noop(),
                  onResetClientConnectLink: ProbeMessage.Noop(),
                  onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                  onSubmitCreateApiKey: ProbeMessage.Noop(),
                  onSubmitCreateWebhook: ProbeMessage.Noop(),
                  onSubmitCreateWorkspace: ProbeMessage.Noop(),
                  onSubmitInviteMember: ProbeMessage.Noop(),
                  onSubmitRegisterOAuthApp: ProbeMessage.Noop(),
                  onSubmitUploadMedia: ProbeMessage.Noop(),
                  onToggleApiKeyScope: () => ProbeMessage.Noop(),
                  onToggleWebhookEvent: () => ProbeMessage.Noop(),
                  recoveryCodes: [],
                  revealTokenLabel: "",
                  revealTokenValue: "",
                  uploadAltText: "",
                  uploadFilename: "",
                  uploadMediaType: "image/png",
                  webhookEvents: [],
                  webhookUrl: "",
                  workspace: ws,
                }),
              ),
          });
        const deletePaidHtml = yield* HtmlServer.renderToHtml(makeDeleteWsProbe(paidWorkspace), {});
        assert.include(
          deletePaidHtml.html,
          "Active Pro subscription ends immediately without refund",
        );
        const deleteFreeHtml = yield* HtmlServer.renderToHtml(
          makeDeleteWsProbe({ ...paidWorkspace, planTier: "free" }),
          {},
        );
        assert.notInclude(deleteFreeHtml.html, "ends immediately without refund");

        // TikTok creator_info error state renders explicit Retry button
        const TikTokErrorProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComplianceTikTokErrorProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            ComposerView(h, {
              connections: [tiktokConnection],
              draft: {
                ...makeDefaultComposerDraft([tiktokConnection], "UTC"),
                mediaIds: [sampleVideo.id],
                platforms: ["tiktok"],
                text: "Clip caption",
                tiktokMode: "directPost",
              },
              isLiveMode: true,
              mediaAssets: [sampleVideo],
              onChangeFirstComment: () => ProbeMessage.Noop(),
              onChangeInstagramFormat: () => ProbeMessage.Noop(),
              onChangeScheduledAt: () => ProbeMessage.Noop(),
              onChangeText: () => ProbeMessage.Noop(),
              onChangeThreadFollowUp: () => ProbeMessage.Noop(),
              onChangeTiktokMode: () => ProbeMessage.Noop(),
              onChangeTiktokOptions: () => ProbeMessage.Noop(),
              onChangeTitle: () => ProbeMessage.Noop(),
              onChangeXOverride: () => ProbeMessage.Noop(),
              onChangeYoutubeOptions: () => ProbeMessage.Noop(),
              onMoveXLinkToReply: ProbeMessage.Noop(),
              onRemoveXLinksForCloud: ProbeMessage.Noop(),
              onRetryTikTokCreatorInfo: ProbeMessage.Noop(),
              onSaveDraft: ProbeMessage.Noop(),
              onSchedulePost: ProbeMessage.Noop(),
              onSelectPreviewPlatform: () => ProbeMessage.Noop(),
              onSubmitForReview: ProbeMessage.Noop(),
              onToggleMedia: () => ProbeMessage.Noop(),
              onTogglePlatform: () => ProbeMessage.Noop(),
              onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
              previewPlatform: "tiktok",
              savedNotice: null,
              tiktokCreatorInfo: null,
              tiktokCreatorInfoError: "TikTok API timeout",
              tiktokCreatorInfoStatus: "error",
              timeZone: "UTC",
              xLinkPostsBlockedOnCloud: true,
            }),
        });
        const ttErrHtml = yield* HtmlServer.renderToHtml(TikTokErrorProbe, {});
        assert.include(ttErrHtml.html, "TikTok creator settings unavailable");
        assert.include(ttErrHtml.html, "Retry loading TikTok settings");
      }),
  );

  it.effect(
    "App loads TikTok creator_info across all composer activation paths, supports retry, and never leaks creator settings across workspaces",
    () =>
      Effect.gen(function* () {
        const makeLiveLayer = (initialPath: string) =>
          Layer.mergeAll(
            Router.memory({ routes: AppRoute, url: initialPath }),
            WorkspaceSnapshotQuery.layerSample,
            makeAppPersistenceLayer("user_tt_app_test", "ws_tt_a"),
          );

        const wsA = {
          ...makeEmptyWorkspaceRecord({ id: "ws_tt_a", name: "Alpha Studio", slug: "alpha" }),
          connections: [{ ...tiktokConnection, handle: "@alpha_tt", id: "soc_tt_a" }],
          mediaAssets: [sampleVideo],
          summaryOnly: false,
        };
        const wsB = {
          ...makeEmptyWorkspaceRecord({ id: "ws_tt_b", name: "Beta Studio", slug: "beta" }),
          connections: [{ ...tiktokConnection, handle: "@beta_tt", id: "soc_tt_b" }],
          mediaAssets: [sampleVideo],
          summaryOnly: false,
        };

        const creatorA = {
          canPost: true,
          commentDisabled: false,
          creatorNickname: "Alpha Creator",
          creatorUsername: "alpha_tt",
          duetDisabled: false,
          maxVideoPostDurationSec: 600,
          privacyLevelOptions: ["PUBLIC_TO_EVERYONE" as const],
          stitchDisabled: false,
        };
        const creatorB = {
          canPost: false,
          cannotPostReason: "Beta hit daily limit",
          commentDisabled: true,
          creatorNickname: "Beta Creator",
          creatorUsername: "beta_tt",
          duetDisabled: true,
          maxVideoPostDurationSec: 60,
          privacyLevelOptions: ["SELF_ONLY" as const],
          stitchDisabled: true,
        };

        const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
        const origLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
        const mockLocation = {
          assign: () => undefined,
          href: "https://app.peal.example/alpha/publish/new",
          origin: "https://app.peal.example",
          pathname: "/alpha/publish/new",
          protocol: "https:",
          search: "",
        };
        Object.defineProperty(globalThis, "window", {
          configurable: true,
          value: { location: mockLocation },
          writable: true,
        });
        Object.defineProperty(globalThis, "location", {
          configurable: true,
          value: mockLocation,
          writable: true,
        });

        const makeSessionBundle = (workspaces: readonly (typeof wsA)[]) => ({
          billingEnabled: true,
          oauthProviders: null,
          runtimeConfig: {
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: true,
            posthogHost: "https://eu.i.posthog.com",
            posthogProxyPath: "/ingest",
            posthogPublicKey: null,
            providers: { github: false, google: false, saml: false },
          },
          session: {
            authenticated: true,
            linkedProviders: [] as readonly string[],
            user: {
              email: "maya@alpha.example",
              id: "usr_maya",
              name: "Maya",
              twoFactorEnabled: false,
            },
            workspaces: [] as readonly never[],
          },
          sessionError: null,
          sessions: [] as readonly never[],
          workspaces,
        });

        try {
          // 1. BrowserSessionHydrated directly on /alpha/publish/new starts loading creator_info (never stuck in idle)
          const story = yield* Story.make(App, {
            route: AppRoute.PublishNew({ params: { workspace: "alpha" } }),
          }).pipe(Effect.provide(makeLiveLayer("/alpha/publish/new")));
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          story.resolve(LoadBrowserSessionCommand, makeSessionBundle([wsA, wsB]));
          story.loaded("persistedWorkspace", story.model.snapshot);
          assert.strictEqual(story.model.composerTikTokCreatorInfoStatus, "loading");
          assert.strictEqual(story.model.composerTikTokCreatorInfoAccountId, "soc_tt_a");

          // Simulate initial failure -> error state, then explicit RetriedTikTokCreatorInfo -> loading -> loaded
          story.resolve(LoadTikTokCreatorInfoCommand, {
            error: "TikTok timeout",
            ok: false,
            status: 502,
          });
          assert.strictEqual(story.model.composerTikTokCreatorInfoStatus, "error");
          assert.strictEqual(story.model.composerTikTokCreatorInfoError, "TikTok timeout");

          story.send(AppMessage.RetriedTikTokCreatorInfo());
          assert.strictEqual(story.model.composerTikTokCreatorInfoStatus, "loading");
          story.resolve(LoadTikTokCreatorInfoCommand, {
            data: { creatorInfo: creatorA },
            ok: true,
          });
          assert.strictEqual(story.model.composerTikTokCreatorInfoStatus, "loaded");
          assert.strictEqual(
            story.model.composerTikTokCreatorInfo?.creatorNickname,
            "Alpha Creator",
          );

          // 2. Switching from Workspace A to Workspace B immediately clears CREATOR_A and loads soc_tt_b
          story.send(AppMessage.SelectedWorkspace({ workspaceId: "ws_tt_b" }));
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.Publish.push({
              params: { workspace: "beta" },
              search: { view: "list" },
            }),
            "navigated",
          );
          story.keepPending(HydrateWorkspaceCommand);
          assert.isNull(story.model.composerTikTokCreatorInfo);
          assert.strictEqual(story.model.composerTikTokCreatorInfoAccountId, "soc_tt_b");
          assert.strictEqual(story.model.composerTikTokCreatorInfoStatus, "loading");

          // Stale response for Workspace A / soc_tt_a MUST be ignored while Workspace B is active
          story.keepPending(LoadTikTokCreatorInfoCommand);
          story.send(
            AppMessage.TikTokCreatorInfoLoaded({
              creatorInfo: creatorA,
              error: null,
              ok: true,
              socialAccountId: "soc_tt_a",
              workspaceId: "ws_tt_a",
            }),
          );
          assert.isNull(story.model.composerTikTokCreatorInfo);
          assert.strictEqual(story.model.composerTikTokCreatorInfoStatus, "loading");

          // Attempting to schedule in Workspace B before Beta creator_info finishes MUST block
          // (never falls back to Alpha Creator's cached settings!)
          story.send(AppMessage.ChangedComposerText({ value: "Beta post text" }));
          story.send(AppMessage.ToggledComposerMedia({ mediaId: sampleVideo.id }));
          story.send(
            AppMessage.ChangedComposerTiktokOptions({
              options: { privacyLevel: "PUBLIC_TO_EVERYONE" },
            }),
          );
          const toastsBefore = story.model.toasts.length;
          story.send(AppMessage.SavedComposerPost({ status: "scheduled" }));
          assert.isAbove(story.model.toasts.length, toastsBefore);
          assert.strictEqual(story.model.toasts.at(-1)?.tone, "danger");

          // Resolve Beta's creator_info -> Beta cannot post
          const currentCreator = () => story.model.composerTikTokCreatorInfo;
          story.resolve(LoadTikTokCreatorInfoCommand, {
            data: { creatorInfo: creatorB },
            ok: true,
          });
          assert.strictEqual(currentCreator()?.creatorNickname, "Beta Creator");
          assert.strictEqual(currentCreator()?.canPost, false);

          // Settle pending workspace hydration for Beta (and verify WorkspaceHydratedRemote keeps Beta creator_info)
          story.resolve(HydrateWorkspaceCommand, {
            workspace: wsB,
          });
          assert.strictEqual(currentCreator()?.creatorNickname, "Beta Creator");

          // 3. OpenedNewPost / OpenedNewPostForDate / AttachedMediaToComposer / ChangedRoute on a fresh
          // idle workspace all trigger creator_info loading automatically
          const freshStory = yield* Story.make(App, {
            route: AppRoute.Publish({ params: { workspace: "alpha" } }),
          }).pipe(Effect.provide(makeLiveLayer("/alpha/publish")));
          freshStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          freshStory.resolve(LoadBrowserSessionCommand, makeSessionBundle([wsA]));
          freshStory.loaded("persistedWorkspace", freshStory.model.snapshot);
          // On /publish (non-composer route), idle until composer opens
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "idle");

          // OpenedNewPost starts load immediately
          freshStory.send(AppMessage.OpenedNewPost());
          freshStory.resolve(
            AppNavigation.PublishNew.push({ params: { workspace: "alpha" } }),
            "navigated",
          );
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "loading");
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoAccountId, "soc_tt_a");
          freshStory.resolve(LoadTikTokCreatorInfoCommand, {
            data: { creatorInfo: creatorA },
            ok: true,
          });
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "loaded");

          // OpenedNewPostForDate on idle state starts load immediately
          freshStory.send(AppMessage.ToggledComposerPlatform({ platform: "tiktok" }));
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "idle");
          freshStory.send(AppMessage.OpenedNewPostForDate({ date: "2026-12-25" }));
          freshStory.resolve(
            AppNavigation.PublishNew.push({ params: { workspace: "alpha" } }),
            "navigated",
          );
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "loading");
          freshStory.resolve(LoadTikTokCreatorInfoCommand, {
            data: { creatorInfo: creatorA },
            ok: true,
          });

          // ChangedRoute directly to PublishNew starts load when idle
          freshStory.send(AppMessage.ToggledComposerPlatform({ platform: "tiktok" }));
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "idle");
          freshStory.send(AppMessage.ToggledComposerPlatform({ platform: "tiktok" }));
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "loading");
          freshStory.resolve(LoadTikTokCreatorInfoCommand, {
            data: { creatorInfo: creatorA },
            ok: true,
          });
          assert.strictEqual(freshStory.model.composerTikTokCreatorInfoStatus, "loaded");

          // AttachedMediaToComposer starts load on a fresh idle draft containing TikTok
          const attachStory = yield* Story.make(App, {
            route: AppRoute.Media({ params: { workspace: "alpha" } }),
          }).pipe(Effect.provide(makeLiveLayer("/alpha/media")));
          attachStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          attachStory.resolve(LoadBrowserSessionCommand, makeSessionBundle([wsA]));
          attachStory.loaded("persistedWorkspace", attachStory.model.snapshot);
          assert.strictEqual(attachStory.model.composerTikTokCreatorInfoStatus, "idle");
          attachStory.send(AppMessage.AttachedMediaToComposer({ assetId: sampleVideo.id }));
          attachStory.resolve(
            AppNavigation.PublishNew.push({ params: { workspace: "alpha" } }),
            "navigated",
          );
          assert.strictEqual(attachStory.model.composerTikTokCreatorInfoStatus, "loading");
          attachStory.resolve(LoadTikTokCreatorInfoCommand, {
            data: { creatorInfo: creatorA },
            ok: true,
          });
          assert.strictEqual(attachStory.model.composerTikTokCreatorInfoStatus, "loaded");
        } finally {
          if (origWindow !== undefined) {
            Object.defineProperty(globalThis, "window", origWindow);
          } else {
            Object.defineProperty(globalThis, "window", {
              configurable: true,
              value: undefined,
              writable: true,
            });
          }
          if (origLocation !== undefined) {
            Object.defineProperty(globalThis, "location", origLocation);
          } else {
            Object.defineProperty(globalThis, "location", {
              configurable: true,
              value: undefined,
              writable: true,
            });
          }
        }
      }),
  );

  it.effect(
    "renders GDPR privacy notices on ExternalReviewView and InviteAcceptView and gates Peal Cloud legal links on showLegalLinks",
    () =>
      Effect.gen(function* () {
        const makeReviewProbe = (showLegalLinks: boolean) =>
          Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `ComplianceReviewProbe_${String(showLegalLinks)}`,
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              ExternalReviewView(h, {
                commentDrafts: {},
                decisions: [],
                onChangeComment: () => ProbeMessage.Noop(),
                onChangeReviewerName: () => ProbeMessage.Noop(),
                onRecordDecision: () => ProbeMessage.Noop(),
                posts: [],
                reviewerName: "",
                showLegalLinks,
                token: "tok_review_1",
                workspaceName: "Northstar Studio",
              }),
          });

        const cloudReview = yield* HtmlServer.renderToHtml(makeReviewProbe(true), {});
        assert.include(cloudReview.html, "Your reviewer name, decisions, and comments are stored");
        assert.include(cloudReview.html, "https://peal.social/legal/privacy-policy");
        assert.include(cloudReview.html, "https://peal.social/legal/data-deletion");

        const selfHostedReview = yield* HtmlServer.renderToHtml(makeReviewProbe(false), {});
        assert.include(
          selfHostedReview.html,
          "Your reviewer name, decisions, and comments are stored",
        );
        assert.notInclude(selfHostedReview.html, "https://peal.social/legal/privacy-policy");
        assert.notInclude(selfHostedReview.html, "https://peal.social/legal/data-deletion");

        const makeInviteProbe = (showLegalLinks: boolean) =>
          Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `ComplianceInviteProbe_${String(showLegalLinks)}`,
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              InviteAcceptView(h, {
                authenticated: false,
                error: null,
                invitationSlug: "inv_northstar",
                onAccept: ProbeMessage.Noop(),
                onGoToLogin: ProbeMessage.Noop(),
                showLegalLinks,
                submitting: false,
                userEmail: "",
                workspaceLabel: "Northstar Studio",
              }),
          });

        const cloudInvite = yield* HtmlServer.renderToHtml(makeInviteProbe(true), {});
        assert.include(cloudInvite.html, "because a workspace member entered your email address");
        assert.include(cloudInvite.html, "https://peal.social/legal/terms-of-service");
        assert.include(cloudInvite.html, "https://peal.social/legal/privacy-policy");
        assert.include(cloudInvite.html, "https://peal.social/legal/data-deletion");

        const selfHostedInvite = yield* HtmlServer.renderToHtml(makeInviteProbe(false), {});
        assert.include(
          selfHostedInvite.html,
          "because a workspace member entered your email address",
        );
        assert.notInclude(selfHostedInvite.html, "https://peal.social/legal/privacy-policy");
        assert.notInclude(selfHostedInvite.html, "https://peal.social/legal/terms-of-service");
      }),
  );
});
