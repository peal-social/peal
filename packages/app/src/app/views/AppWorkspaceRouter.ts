import { pealButton, pealEmptyState, pealIcons } from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Html } from "effect/ui/html";
import { isTikTokAdsConfigured } from "../../api/PealBackendClient.ts";
import { adsView } from "../../features/ads/AdsView.ts";
import { analyticsView } from "../../features/analytics/AnalyticsView.ts";
import type { MediaActions } from "../../features/media/MediaView.ts";
import { mediaView } from "../../features/media/MediaView.ts";
import { appModals } from "../../features/modals/AppModals.ts";
import { overviewStatusesOf, overviewView } from "../../features/overview/OverviewView.ts";
import type { PublishRowActions } from "../../features/publish/PublishView.ts";
import { publishView } from "../../features/publish/PublishView.ts";
import type { ReviewBatchActions } from "../../features/publish/ReviewBatches.ts";
import { AppRoute } from "../../routes.ts";
import { trendOutcomeFor } from "../../state/AnalyticsTrend.ts";
import type {
  SampleMediaAsset,
  SampleQueueSlot,
  SampleReviewBatchSummary,
  SampleWorkspace,
  WorkspaceHydrationSection,
} from "../../state/WorkspaceData.ts";
import { activeConnections } from "../../state/WorkspaceData.ts";
import { restrictedSectionStatus, sectionStatus } from "../../state/WorkspaceSections.ts";
import { trendRequestOf } from "../AnalyticsTrendLoader.ts";
import { isOverviewRoute, xPostingLimitsOf } from "../AppHelpers.ts";
import type { AppModel } from "../handlers/shared.ts";
import {
  AppMessage,
  isLiveMutating,
  resolveActiveTikTokCreatorInfo,
  threadsPlaceSearch,
} from "../handlers/shared.ts";
import { isLoadFailureShown } from "../WorkspaceToasts.ts";
import { renderSettingsRoute } from "./AppSettingsRouter.ts";
import { sectionNotice } from "./SectionNotice.ts";
import { trendNotice } from "./TrendNotice.ts";

interface WorkspaceRenderContext {
  readonly model: AppModel;
  readonly runtimeHostPrefix: string;
  readonly runtimeMcpUrl: string;
  readonly workspace: SampleWorkspace;
}

/** Builds contextual pill header actions for the active workspace or settings route. */
export const buildHeaderActions = (
  h: Html.H<AppMessage>,
  model: AppModel,
  workspace: SampleWorkspace,
) => {
  const isPublishRoute =
    model.route._tag === "Publish" ||
    model.route._tag === "PublishNew" ||
    model.route._tag === "PublishPost";
  const onOverview = isOverviewRoute(model.route);
  const reviewCount = workspace.posts.filter((post) => post.status === "inReview").length;
  const showShareReviewAction = reviewCount > 0 || model.onboardingRole === "agency";
  // Without the page itself, its action would only end in a refusal.
  const isHiddenFromRole = (capability: string, section: WorkspaceHydrationSection) =>
    restrictedSectionStatus(workspace, {
      capability,
      section,
      userId: model.snapshot.account.id,
    }) === "forbidden";

  return [
    isPublishRoute &&
      showShareReviewAction &&
      pealButton(h, {
        children: ["Share review link"],
        key: "hdr-review-link",
        onPress: AppMessage.OpenedReviewBatchPreview(),
        variant: "secondary",
      }),
    (isPublishRoute || onOverview) &&
      pealButton(h, {
        children: ["New post"],
        key: "hdr-new-post",
        onPress: AppMessage.OpenedNewPost(),
        variant: "primary",
      }),
    model.route._tag === "Media" &&
      pealButton(h, {
        children: ["Upload media"],
        key: "hdr-upload-media",
        onPress: AppMessage.OpenedModal({ modal: "uploadMedia" }),
        variant: "primary",
      }),
    model.route._tag === "SettingsConnections" &&
      pealButton(h, {
        children: ["Client link"],
        key: "hdr-client-connect-link",
        onPress: AppMessage.OpenedModal({ modal: "clientConnectLink" }),
        variant: "secondary",
      }),
    model.route._tag === "SettingsConnections" &&
      pealButton(h, {
        children: ["Add connection"],
        key: "hdr-add-connection",
        onPress: AppMessage.OpenedModal({ modal: "addConnection" }),
        variant: "primary",
      }),
    model.route._tag === "SettingsMembers" &&
      pealButton(h, {
        children: ["Invite member"],
        key: "hdr-invite-member",
        onPress: AppMessage.OpenedModal({ modal: "inviteMember" }),
        variant: "primary",
      }),
    model.route._tag === "SettingsApiKeys" &&
      pealButton(h, {
        children: ["Create API key"],
        key: "hdr-create-api-key",
        onPress: AppMessage.OpenedModal({ modal: "createApiKey" }),
        variant: "primary",
      }),
    model.route._tag === "SettingsOAuthApps" &&
      !isHiddenFromRole("workspace:write", "enterprise") &&
      pealButton(h, {
        children: ["Register app"],
        key: "hdr-register-oauth",
        onPress: AppMessage.OpenedModal({ modal: "registerOAuthApp" }),
        variant: "primary",
      }),
    model.route._tag === "SettingsWebhooks" &&
      !isHiddenFromRole("webhooks:manage", "webhooks") &&
      pealButton(h, {
        children: ["Create webhook"],
        key: "hdr-create-webhook",
        onPress: AppMessage.OpenedModal({ modal: "createWebhook" }),
        variant: "primary",
      }),
  ];
};

const EMPTY_MEDIA_ASSETS: readonly SampleMediaAsset[] = [];
const EMPTY_QUEUE_SLOTS: readonly SampleQueueSlot[] = [];
const EMPTY_REVIEW_BATCHES: readonly SampleReviewBatchSummary[] = [];

const publishRowActions: PublishRowActions<AppMessage> = {
  onBoostPost: (postId) => AppMessage.OpenedBoostForPost({ postId }),
  onCloseMenus: AppMessage.ClosedOverlays(),
  onDeletePost: (postId) => AppMessage.DeletedPost({ postId }),
  onDuplicatePost: (postId) => AppMessage.DuplicatedPost({ postId }),
  onOpenPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
  onRetryFailedPost: (postId) => AppMessage.RetriedFailedPost({ postId }),
  onReviewPost: (postId, decision) => AppMessage.ReviewedPost({ decision, postId }),
  onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
};

const reviewBatchActions: ReviewBatchActions<AppMessage> = {
  onCopyLink: (reviewBatchId) => AppMessage.RequestedReviewBatchLink({ reviewBatchId }),
  onOpenPost: publishRowActions.onOpenPost,
  onRetryDetail: (reviewBatchId) => AppMessage.RetriedReviewBatchDetail({ reviewBatchId }),
  onRevoke: (reviewBatchId) => AppMessage.RevokedReviewBatch({ reviewBatchId }),
  onToggle: (reviewBatchId) => AppMessage.ToggledReviewBatch({ reviewBatchId }),
};

const onCalendarStep = (delta: -1 | 0 | 1) => AppMessage.SteppedCalendarPeriod({ delta });

const onCreateForDate = (date: string) => AppMessage.OpenedNewPostForDate({ date });

const onToggleComposerMedia = (mediaId: string) => AppMessage.ToggledComposerMedia({ mediaId });

const onLoadMoreComposerMedia = AppMessage.LoadedMoreComposerMedia();
const onLoadMorePublishPosts = AppMessage.LoadedMorePublishPosts();
const onLoadMoreMediaAssets = AppMessage.LoadedMoreMediaAssets();
const onLoadMoreAnalyticsRows = AppMessage.LoadedMoreAnalyticsRows();

const mediaActions: MediaActions<AppMessage> = {
  onAttachToComposer: (assetId) => AppMessage.AttachedMediaToComposer({ assetId }),
  onCloseMenus: publishRowActions.onCloseMenus,
  onDeleteAsset: (assetId) => AppMessage.DeletedMediaAsset({ assetId }),
  onToggleRowMenu: publishRowActions.onToggleRowMenu,
  onUpdateAltText: (assetId, altText) => AppMessage.UpdatedMediaAltText({ altText, assetId }),
};

/**
 * What a post's address opens. A live post is `missing` only once the workspace's posts are read:
 * before that the list shows, and the composer opens when the post arrives.
 */
const postAddressState = (
  model: AppModel,
  workspace: SampleWorkspace,
  postId: string,
): "loading" | "missing" | "open" => {
  if (
    model.composerDraft.editingPostId === postId ||
    workspace.posts.some((post) => post.id === postId)
  ) {
    return "open";
  }

  return isLiveMutating(model) && workspace.postsSynced !== true ? "loading" : "missing";
};

/** Renders the active route body inside the rounded-2xl workspace canvas. */
export const renderMainWorkspaceRoute = (
  h: Html.H<AppMessage>,
  context: WorkspaceRenderContext,
) => {
  const { model, workspace } = context;
  const loadFailureShown = isLoadFailureShown(model, workspace);
  const noticeFor = (subject: string, ...needed: readonly WorkspaceHydrationSection[]) =>
    sectionNotice(h, {
      loadFailureShown,
      status: sectionStatus(workspace, ...needed),
      subject,
    });
  const trendOutcome = trendOutcomeFor(model.analyticsTrend, trendRequestOf(model));
  const trend = {
    trendNotice: trendNotice(h, trendOutcome),
    trendSeries: trendOutcome?._tag === "Loaded" ? trendOutcome.series : null,
  };
  const composerOpen =
    model.route._tag === "PublishNew" ||
    (model.route._tag === "PublishPost" &&
      postAddressState(model, workspace, model.route.params.postId) === "open");

  const renderPublishContent = () => {
    const activeTikTok = resolveActiveTikTokCreatorInfo(model, workspace, model.composerDraft);
    const xLimits = xPostingLimitsOf(workspace, model.serverBillingEnabled);

    return publishView(h, {
      calendarPeriodOffset: model.calendarPeriodOffset,
      calendarRange: model.calendarRange,
      composer: {
        connections: activeConnections(workspace),
        connectionsNotice: noticeFor("your accounts", "connections"),
        draft: model.composerDraft,
        mediaAssets: workspace.mediaAssets,
        mediaNotice: noticeFor("media", "media"),
        mediaVisibleCount: model.composerMediaVisibleCount,
        onChangeFirstComment: (value) => AppMessage.ChangedComposerFirstComment({ value }),
        onChangeInstagramFormat: (format) => AppMessage.ChangedComposerInstagramFormat({ format }),
        onChangeScheduledAt: (value) => AppMessage.ChangedComposerScheduledAt({ value }),
        onChangeText: (value) => AppMessage.ChangedComposerText({ value }),
        onChangeThreadFollowUp: (value) => AppMessage.ChangedComposerThreadFollowUp({ value }),
        onChangeTiktokMode: (mode) => AppMessage.ChangedComposerTiktokMode({ mode }),
        onChangeTiktokOptions: (options) => AppMessage.ChangedComposerTiktokOptions({ options }),
        onChangeTitle: (value) => AppMessage.ChangedComposerTitle({ value }),
        onChangeXOverride: (value) => AppMessage.ChangedComposerXOverride({ value }),
        onChangeYoutubeOptions: (options) => AppMessage.ChangedComposerYoutubeOptions({ options }),
        onLoadMoreMedia: onLoadMoreComposerMedia,
        onMoveXLinkToReply: AppMessage.MovedXLinkToSelfReply(),
        ...((workspace.queueSlots ?? EMPTY_QUEUE_SLOTS).length > 0
          ? { onPickNextQueueSlot: AppMessage.PickedNextQueueSlot() }
          : {}),
        onOpenConnections: AppMessage.NavigatedToSettings({ page: "connections" }),
        onRemoveXLinksForCloud: AppMessage.RemovedXLinksForCloud(),
        onRetryTikTokCreatorInfo: AppMessage.RetriedTikTokCreatorInfo(),
        onSaveDraft: AppMessage.SavedComposerPost({ status: "draft" }),
        onSchedulePost: AppMessage.SavedComposerPost({ status: "scheduled" }),
        onSelectPreviewPlatform: (platform) => AppMessage.ChangedPreviewPlatform({ platform }),
        onSubmitForReview: AppMessage.SavedComposerPost({ status: "inReview" }),
        onToggleMedia: onToggleComposerMedia,
        onTogglePlatform: (platform) => AppMessage.ToggledComposerPlatform({ platform }),
        onToggleXLinkCapConfirmed: (confirmed) => AppMessage.ToggledComposerXLinkCap({ confirmed }),
        isLiveMode: isLiveMutating(model),
        isSaving: model.savingComposerWorkspaceId === workspace.id,
        planNotice:
          model.serverBillingEnabled === false ? null : noticeFor("your plan", "entitlements"),
        previewPlatform: model.composerPreviewPlatform,
        ...(model.oauthProviders?.social.threads.locationTaggingEnabled === true
          ? {
              threadsPlaces: {
                chosen: model.composerDraft.threadsOptions,
                onChoose: (options) => AppMessage.ChangedComposerThreadsOptions({ options }),
                onQuery: (value) => AppMessage.ChangedThreadsPlaceQuery({ value }),
                onSearch: AppMessage.SearchedThreadsPlaces(),
                ...threadsPlaceSearch(model),
              },
            }
          : {}),
        tiktokCreatorInfo: activeTikTok.creatorInfo,
        tiktokCreatorInfoError: activeTikTok.creatorInfoError,
        tiktokCreatorInfoStatus: activeTikTok.creatorInfoStatus,
        timeZone: workspace.timezone,
        xLinkPostsBlockedOnCloud: xLimits.linksBlocked,
        xPostsUnavailableOnPlan: xLimits.postsUnavailable,
        youtubeFirstCommentEnabled:
          model.oauthProviders?.social.youtube.firstCommentEnabled ?? false,
      },
      composerOpen,
      expandedReviewBatchId: model.expandedReviewBatchId,
      notice: noticeFor("posts", "posts"),
      onAddQueueSlot: AppMessage.AddedQueueSlot(),
      onBoostPost: publishRowActions.onBoostPost,
      onCalendarStep,
      onChangePlatformFilter: (filter) => AppMessage.ChangedPublishPlatformFilter({ filter }),
      onChangeQueueSlotDay: (dayOfWeek) => AppMessage.ChangedQueueSlotDay({ dayOfWeek }),
      onChangeQueueSlotTime: (time) => AppMessage.ChangedQueueSlotTime({ time }),
      onChangeSearchQuery: (query) => AppMessage.ChangedPublishSearchQuery({ query }),
      onChangeSort: (sort) => AppMessage.ChangedPublishSort({ sort }),
      onChangeStatusFilter: (filter) => AppMessage.ChangedPublishStatusFilter({ filter }),
      onClearFilters: AppMessage.ClearedPublishFilters(),
      onCloseComposer: AppMessage.ClosedComposer(),
      onCloseMenus: publishRowActions.onCloseMenus,
      onCreateForDate,
      onCreatePost: AppMessage.OpenedNewPost(),
      onDeletePost: publishRowActions.onDeletePost,
      onDuplicatePost: publishRowActions.onDuplicatePost,
      onLoadMore: onLoadMorePublishPosts,
      onOpenPost: publishRowActions.onOpenPost,
      onRemoveQueueSlot: (dayOfWeek, time) => AppMessage.RemovedQueueSlot({ dayOfWeek, time }),
      onRequestComposerDismiss: AppMessage.RequestedComposerDismiss(),
      onRetryFailedPost: publishRowActions.onRetryFailedPost,
      ...(publishRowActions.onReviewPost !== undefined
        ? { onReviewPost: publishRowActions.onReviewPost }
        : {}),
      onSelectCalendarRange: (range, periodOffset = 0) =>
        AppMessage.ChangedCalendarRange({ periodOffset, range }),
      onSelectViewMode: (view) => AppMessage.ChangedPublishViewMode({ view }),
      onShareReviewBatch: AppMessage.OpenedReviewBatchPreview(),
      onToggleRowMenu: publishRowActions.onToggleRowMenu,
      openRowMenuId: model.openRowMenuId,
      pinnedPostId: model.pinnedPublishPostId,
      platformFilter: model.publishPlatformFilter,
      posts: workspace.posts,
      queueSlotDayDraft: model.queueSlotDayDraft,
      queueSlotTimeDraft: model.queueSlotTimeDraft,
      queueSlots: workspace.queueSlots ?? EMPTY_QUEUE_SLOTS,
      reviewBatchActions,
      reviewBatchDetails: model.reviewBatchDetails,
      reviewBatches: workspace.reviewBatches ?? EMPTY_REVIEW_BATCHES,
      reviewMedia: workspace.reviewMedia ?? EMPTY_MEDIA_ASSETS,
      rowActions: publishRowActions,
      searchQuery: model.publishSearchQuery,
      sort: model.publishSort,
      statusFilter: model.publishStatusFilter,
      timezone: workspace.timezone,
      useCurrentDate: isLiveMutating(model) || model.isDemoMode,
      viewMode: model.publishViewMode,
      visibleCount: model.publishVisibleCount,
    });
  };

  const renderOverview = () =>
    overviewView(h, {
      loadFailureShown,
      onCreatePost: AppMessage.OpenedNewPost(),
      onOpenAds: AppMessage.NavigatedToSection({ section: "ads" }),
      onOpenAnalytics: AppMessage.NavigatedToSection({ section: "analytics" }),
      onOpenConnections: AppMessage.NavigatedToSettings({ page: "connections" }),
      onOpenPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
      onOpenPublish: AppMessage.NavigatedToSection({ section: "publish" }),
      onOpenReviews: AppMessage.ChangedPublishViewMode({ view: "queue" }),
      onOpenSecurity: AppMessage.NavigatedToSettings({ page: "security" }),
      onRetryLoad: AppMessage.RetriedWorkspaceLoad(),
      statuses: overviewStatusesOf(workspace, model.snapshot.account.id),
      workspace,
    });

  const renderSettings = () => renderSettingsRoute(h, context);

  return AppRoute.match(model.route, {
    AccountSettings: renderSettings,
    AccountSettingsAppearance: renderSettings,
    AccountSettingsNotifications: renderSettings,
    AccountSettingsSecurity: renderSettings,
    Ads: () =>
      (workspace.adAccounts.length === 0 ? noticeFor("ads", "ads") : null) ??
      adsView(h, {
        accounts: workspace.adAccounts,
        activeMetric: model.adsMetric,
        activeTab: model.adsTab,
        boostPost:
          model.boostPostId === null
            ? null
            : (workspace.posts.find((post) => post.id === model.boostPostId) ?? null),
        campaigns: workspace.adCampaigns,
        boostDraft: model.boostDraft,
        campaignsNotice: noticeFor("campaigns", "analytics"),
        chartRange: model.chartRange,
        dailyCapDrafts: model.adDailyCapDrafts,
        hoveredChartIndex: model.hoveredChartIndex,
        isDemoMode: model.isDemoMode || workspace.sampleDataActive,
        monthlyCeilingDrafts: model.adMonthlyCeilingDrafts,
        onApproveProposal: (proposalId) => AppMessage.ApprovedAdProposal({ proposalId }),
        onChangeAccountDailyCap: (accountId, dollars) =>
          AppMessage.ChangedAdAccountDailyCap({ accountId, dollars }),
        onChangeBoostDraft: (field, value) => AppMessage.ChangedBoostDraft({ field, value }),
        onChangeAccountMonthlyCeiling: (accountId, dollars) =>
          AppMessage.ChangedAdAccountMonthlyCeiling({ accountId, dollars }),
        onConnectAdNetwork: (network) => AppMessage.StartedAdOAuth({ network }),
        onCreateBoostProposal: (postId) => AppMessage.CreatedBoostProposal({ postId }),
        onDisconnectAdAccount: (accountId) => AppMessage.DisconnectedAdAccount({ accountId }),
        onDismissBoostPrompt: AppMessage.DismissedBoostPrompt(),
        onHoverChartPoint: (index) => AppMessage.HoveredChartPoint({ index }),
        onRejectProposal: (proposalId) => AppMessage.RejectedAdProposal({ proposalId }),
        onResolveOutcome: (proposalId, outcome) =>
          AppMessage.ResolvedAdOutcome({ outcome, proposalId }),
        onRollbackProposal: (proposalId) => AppMessage.RolledBackAdProposal({ proposalId }),
        onSaveAccountCaps: (accountId) => AppMessage.SavedAdAccountCaps({ accountId }),
        onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
        onSelectMetric: (metric) => AppMessage.ChangedAdsMetric({ metric }),
        onSelectTab: (tab) => AppMessage.ChangedAdsTab({ tab }),
        onToggleAccountWrites: (accountId, enableWrites) =>
          AppMessage.ToggledAdAccountWrites({ accountId, enableWrites }),
        proposals: workspace.changeProposals,
        nowMs: Effect.runSync(Clock.currentTimeMillis),
        ...trend,
        workspaceId: workspace.id,
        tiktokAdsConfigured: isTikTokAdsConfigured(model.oauthProviders),
      }),
    Analytics: () =>
      analyticsView(h, {
        activeMetric: model.analyticsMetric,
        chartRange: model.chartRange,
        hasConnections: workspace.connections.length > 0,
        hoveredChartIndex: model.hoveredChartIndex,
        isDemoMode: model.isDemoMode || workspace.sampleDataActive,
        metrics: workspace.organicMetrics,
        notice: noticeFor("analytics", "analytics", "connections"),
        onDownloadCsv: AppMessage.DownloadedAnalyticsCsv(),
        onHoverChartPoint: (index) => AppMessage.HoveredChartPoint({ index }),
        onLoadMore: onLoadMoreAnalyticsRows,
        onOpenConnections: AppMessage.NavigatedToSettings({ page: "connections" }),
        onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
        onSelectMetric: (metric) => AppMessage.ChangedAnalyticsMetric({ metric }),
        onSelectOriginFilter: (filter) => AppMessage.ChangedAnalyticsOriginFilter({ filter }),
        originFilter: model.analyticsOriginFilter,
        ...trend,
        visibleCount: model.analyticsVisibleCount,
      }),
    ChooseAccount: () => null,
    Connect: () => null,
    Demo: renderOverview,
    Index: renderOverview,
    Invite: () => null,
    Login: () => null,
    Media: () =>
      mediaView(h, {
        actions: mediaActions,
        activeFilter: model.mediaFilter,
        assets: workspace.mediaAssets,
        notice: noticeFor("media", "media"),
        onChangeSearch: (query) => AppMessage.ChangedMediaSearch({ query }),
        onClearFilters: AppMessage.ClearedMediaFilters(),
        onLoadMore: onLoadMoreMediaAssets,
        onOpenUploadModal: AppMessage.OpenedModal({ modal: "uploadMedia" }),
        onSelectFilter: (filter) => AppMessage.ChangedMediaFilter({ filter }),
        openRowMenuId: model.openRowMenuId,
        pinnedAssetId: model.pinnedMediaAssetId,
        searchQuery: model.mediaSearch,
        visibleCount: model.mediaVisibleCount,
      }),
    NotFound: () =>
      pealEmptyState(h, {
        action: [
          pealButton(h, {
            children: ["Go to Overview"],
            onPress: AppMessage.NavigatedToSection({ section: "overview" }),
            variant: "secondary",
          }),
        ],
        icon: pealIcons.search,
        title: "This page doesn't exist",
      }),
    OAuthConsent: () => null,
    OnboardingWelcome: () => null,
    Publish: renderPublishContent,
    PublishNew: renderPublishContent,
    PublishPost: ({ params }) =>
      postAddressState(model, workspace, params.postId) === "missing"
        ? pealEmptyState(h, {
            action: [
              pealButton(h, {
                children: ["Go to Publish"],
                onPress: AppMessage.NavigatedToSection({ section: "publish" }),
                variant: "secondary",
              }),
            ],
            description: "It may have been deleted, or the link may be wrong.",
            icon: pealIcons.search,
            title: "This post doesn't exist",
          })
        : renderPublishContent(),
    Review: () => null,
    SettingsApiKeys: renderSettings,
    SettingsBilling: renderSettings,
    SettingsConnections: renderSettings,
    SettingsGeneral: renderSettings,
    SettingsLogs: renderSettings,
    SettingsMcp: renderSettings,
    SettingsMembers: renderSettings,
    SettingsOAuthApps: renderSettings,
    SettingsSecurity: renderSettings,
    SettingsWebhooks: renderSettings,
    Signup: () => null,
    WorkspaceIndex: renderOverview,
  });
};

/** Renders all global workspace & account modals wired to `AppMessage`. */
export const renderWorkspaceModals = (h: Html.H<AppMessage>, context: WorkspaceRenderContext) => {
  const { model, runtimeHostPrefix, workspace } = context;

  return appModals(h, {
    accountEmail: model.snapshot.account.email,
    activeModal: model.activeModal,
    apiKeyName: model.newApiKeyName,
    apiKeyPreset: model.apiKeyPreset,
    apiKeyScopes: model.apiKeyScopes,
    blueskyAppPassword: model.blueskyAppPassword,
    blueskyIdentifier: model.blueskyIdentifier,
    checkoutConfirmTier: model.checkoutConfirmTier,
    checkoutTermsAccepted: model.checkoutTermsAccepted,
    copiedFieldId: model.copiedFieldId,
    deleteAccountConfirm: model.deleteAccountConfirm,
    ...(isLiveMutating(model)
      ? {
          deleteAccountPassword: model.deleteAccountPassword,
          onChangeDeleteAccountPassword: (value: string) =>
            AppMessage.ChangedDeleteAccountPassword({ value }),
        }
      : {}),
    deleteWorkspaceSlugConfirm: model.deleteWorkspaceSlugConfirm,
    hostPrefix: runtimeHostPrefix,
    inviteEmail: model.inviteEmail,
    inviteRole: model.inviteRole,
    newWorkspaceName: model.newWorkspaceName,
    newWorkspaceSlug: model.newWorkspaceSlug,
    oauthAppName: model.newOAuthAppName,
    oauthProviders: model.oauthProviders,
    oauthRedirectUri: model.newOAuthRedirectUri,
    onChangeApiKeyName: (name) => AppMessage.ChangedNewApiKeyName({ name }),
    onChangeBlueskyAppPassword: (value) => AppMessage.ChangedBlueskyAppPassword({ value }),
    onChangeBlueskyIdentifier: (value) => AppMessage.ChangedBlueskyIdentifier({ value }),
    onChangeDeleteAccountConfirm: (value) => AppMessage.ChangedDeleteAccountConfirm({ value }),
    onChangeDeleteWorkspaceSlug: (value) => AppMessage.ChangedDeleteWorkspaceSlug({ value }),
    onChangeInviteEmail: (email) => AppMessage.ChangedInviteEmail({ email }),
    onChangeInviteRole: (role) => AppMessage.ChangedInviteRole({ role }),
    onChangeNewWorkspaceName: (name) => AppMessage.ChangedNewWorkspaceName({ name }),
    onChangeNewWorkspaceSlug: (slug) => AppMessage.ChangedNewWorkspaceSlug({ slug }),
    onChangeOAuthAppName: (name) => AppMessage.ChangedNewOAuthAppName({ name }),
    onChangeOAuthRedirectUri: (uri) => AppMessage.ChangedNewOAuthRedirectUri({ uri }),
    onChangeTwoFactorSetupCode: (value) => AppMessage.ChangedTwoFactorSetupCode({ value }),
    onChangeUploadAltText: (value) => AppMessage.ChangedUploadAltText({ value }),
    onChangeWebhookUrl: (url) => AppMessage.ChangedNewWebhookUrl({ url }),
    onChangeWithdrawEmail: (value) => AppMessage.ChangedWithdrawEmail({ value }),
    onChangeWithdrawName: (value) => AppMessage.ChangedWithdrawName({ value }),
    onClose: AppMessage.ClosedModal(),
    keepAccountsTier: model.keepAccountsTier,
    keptAccountIds: model.keptAccountIds,
    onChooseAccountsToKeep: AppMessage.ChangedPlanTier({ tier: "free" }),
    onConfirmCancelPlan: AppMessage.CancelledSubscription(),
    onConfirmCheckoutPlan: AppMessage.ConfirmedCheckoutPlan(),
    onConfirmKeptAccounts: AppMessage.ConfirmedKeptAccounts(),
    onToggleCheckoutTermsAccepted: AppMessage.ToggledCheckoutTermsAccepted(),
    onToggleKeptAccount: (connectionId) => AppMessage.ToggledKeptAccount({ connectionId }),
    onConfirmDeleteAccount: AppMessage.DeletedAccount(),
    onConfirmDeleteWorkspace: AppMessage.ErasedWorkspace(),
    onConfirmTwoFactorSetup: AppMessage.ConfirmedTwoFactorSetup(),
    onConfirmWithdrawContract: AppMessage.ConfirmedWithdrawContract(),
    onConnectPlatform: (platform, loginKind) =>
      AppMessage.ConnectedClientPlatform({
        ...(loginKind !== undefined ? { loginKind } : {}),
        platform,
      }),
    onCopyValue: ({ fieldId, label, value }) => AppMessage.CopiedValue({ fieldId, label, value }),
    onPickUploadFile: AppMessage.PickedUploadFile(),
    onResetClientConnectLink: AppMessage.ResetClientConnectLink(),
    onSelectApiKeyPreset: (preset) => AppMessage.SelectedApiKeyPreset({ preset }),
    onSubmitConnectBluesky: AppMessage.SubmittedBlueskyConnect(),
    onSubmitCreateApiKey: AppMessage.CreatedApiKey(),
    onSubmitCreateWebhook: AppMessage.CreatedWebhookEndpoint(),
    onSubmitCreateWorkspace: AppMessage.CreatedWorkspace(),
    onSubmitInviteMember: AppMessage.InvitedMember(),
    onSubmitRegisterOAuthApp: AppMessage.CreatedOAuthApp(),
    onSubmitUploadMedia: AppMessage.CreatedMediaAsset(),
    onToggleApiKeyScope: (scope) => AppMessage.ToggledApiKeyScope({ scope }),
    onToggleWebhookEvent: (eventName) => AppMessage.ToggledWebhookEvent({ eventName }),
    recoveryCodes: model.recoveryCodes,
    revealTokenLabel: model.revealTokenLabel,
    revealTokenValue: model.revealTokenValue,
    submitting: model.modalSubmitting,
    twoFactorSetupCode: model.twoFactorSetupCode,
    twoFactorSetupError: model.twoFactorSetupError,
    twoFactorTotpUri: model.pendingMfaTotpUri,
    uploadAltText: model.uploadAltText,
    uploadFilename: model.uploadFilename,
    webhookEvents: model.newWebhookEvents,
    webhookUrl: model.newWebhookUrl,
    withdrawConsumerEmail: model.withdrawConsumerEmail,
    withdrawConsumerName: model.withdrawConsumerName,
    withdrawError: model.withdrawError,
    workspace,
  });
};
