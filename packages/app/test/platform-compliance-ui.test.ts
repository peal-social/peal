import { assert, describe, it } from "@effect/vitest";
import { socialPlatformMeta } from "@peal/ui/app";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { AnalyticsView } from "../src/features/analytics/AnalyticsView.ts";
import { AuthScreenView } from "../src/features/auth/AuthViews.ts";
import {
  ComposerView,
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { AppModals } from "../src/features/modals/AppModals.ts";
import { ClientConnectView } from "../src/features/review/ClientConnectView.ts";
import { WorkspaceBillingSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import { makeDemoWorkspaceSnapshot } from "../src/state/WorkspaceData.ts";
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
    assert.strictEqual(socialPlatformMeta.youtube.shortLabel, "YouTube");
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

        // ClientConnectView uses official TikTok label, currency-agnostic caps text, and legal links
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
        assert.include(connectHtml.html, "https://peal.social/legal/privacy-policy");
        assert.include(connectHtml.html, "https://www.youtube.com/t/terms");
        assert.include(connectHtml.html, "https://myaccount.google.com/permissions");

        // AuthScreenView hides unconfigured Google & GitHub providers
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
              twoFactorCode: "",
              twoFactorRequired: false,
              twoFactorUseBackup: false,
            }),
        });

        const authHiddenHtml = yield* HtmlServer.renderToHtml(AuthHiddenProbe, {});
        assert.notInclude(authHiddenHtml.html, "Sign in with Google");
        assert.notInclude(authHiddenHtml.html, "Sign in with GitHub");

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
              onChangeXMonthlyCapDollars: () => ProbeMessage.Noop(),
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
      }),
  );
});
