import { isXLinkPostBlocked, isXPostingUnavailableOnPlan } from "@peal/shared/Pricing";
import type { PealFilterBarMenu } from "@peal/ui/app";
import { PealButton, PealCard, PealIcon, pealIcons } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { isTikTokAdsConfigured } from "../../api/PealBackendClient.ts";
import { AdsView } from "../../features/ads/AdsView.ts";
import { AnalyticsView, buildOrganicCsv } from "../../features/analytics/AnalyticsView.ts";
import { MediaView } from "../../features/media/MediaView.ts";
import { AppModals } from "../../features/modals/AppModals.ts";
import { OverviewView } from "../../features/overview/OverviewView.ts";
import type { PublishRowActions } from "../../features/publish/PublishView.ts";
import { PublishView } from "../../features/publish/PublishView.ts";
import { AppRoute } from "../../routes.ts";
import type {
  SampleMediaAsset,
  SampleQueueSlot,
  SampleReviewBatchSummary,
  SampleWorkspace,
} from "../../state/WorkspaceData.ts";
import { activeConnections } from "../../state/WorkspaceData.ts";
import { isOverviewRoute } from "../AppHelpers.ts";
import type { AppModel } from "../handlers/shared.ts";
import {
  AppMessage,
  isLiveMutating,
  resolveActiveTikTokCreatorInfo,
  threadsPlaceSearch,
} from "../handlers/shared.ts";
import { renderSettingsRoute } from "./AppSettingsRouter.ts";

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

  return [
    onOverview &&
      PealButton(h, {
        children: ["Queue slots"],
        key: "hdr-queue-slots",
        onPress: AppMessage.ChangedPublishViewMode({ view: "queue" }),
        size: "sm",
        variant: "secondary",
      }),
    (isPublishRoute || onOverview) &&
      showShareReviewAction &&
      PealButton(h, {
        children: ["Share review link"],
        key: "hdr-review-link",
        onPress: AppMessage.OpenedReviewBatchPreview(),
        size: "sm",
        variant: "secondary",
      }),
    (isPublishRoute || onOverview) &&
      PealButton(h, {
        children: ["New post"],
        key: "hdr-new-post",
        onPress: AppMessage.OpenedNewPost(),
        shortcut: "C",
        size: "sm",
        variant: "primary",
      }),
    model.route._tag === "Media" &&
      PealButton(h, {
        children: ["Upload media"],
        key: "hdr-upload-media",
        onPress: AppMessage.OpenedModal({ modal: "uploadMedia" }),
        size: "sm",
        variant: "primary",
      }),
    model.route._tag === "SettingsConnections" &&
      h.button
        .key("hdr-connect-link-icon")
        .attrs({
          "aria-label": "Client connect link",
          "data-slot": "icon-button",
          title: "Client connect link",
          type: "button",
        })
        .class(
          "inline-flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-300 dark:hover:text-white cursor-pointer",
        )
        .on("click", AppMessage.OpenedModal({ modal: "clientConnectLink" }))
        .children(PealIcon(h, pealIcons.link2, "h-4 w-4 shrink-0")),
    model.route._tag === "SettingsConnections" &&
      PealButton(h, {
        children: ["Add connection"],
        key: "hdr-add-connection",
        onPress: AppMessage.OpenedModal({ modal: "addConnection" }),
        size: "sm",
        variant: "primary",
      }),
    model.route._tag === "SettingsMembers" &&
      PealButton(h, {
        children: ["Invite member"],
        key: "hdr-invite-member",
        onPress: AppMessage.OpenedModal({ modal: "inviteMember" }),
        shortcut: "M",
        size: "sm",
        variant: "primary",
      }),
    model.route._tag === "SettingsApiKeys" &&
      PealButton(h, {
        children: ["Create API key"],
        key: "hdr-create-api-key",
        onPress: AppMessage.OpenedModal({ modal: "createApiKey" }),
        size: "sm",
        variant: "primary",
      }),
    model.route._tag === "SettingsOAuthApps" &&
      PealButton(h, {
        children: ["Register app"],
        key: "hdr-register-oauth",
        onPress: AppMessage.OpenedModal({ modal: "registerOAuthApp" }),
        size: "sm",
        variant: "primary",
      }),
    model.route._tag === "SettingsWebhooks" &&
      PealButton(h, {
        children: ["Create webhook"],
        key: "hdr-create-webhook",
        onPress: AppMessage.OpenedModal({ modal: "createWebhook" }),
        size: "sm",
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

const onCalendarStep = (delta: -1 | 0 | 1) => AppMessage.SteppedCalendarPeriod({ delta });
const onCreateForDate = (date: string) => AppMessage.OpenedNewPostForDate({ date });
const onToggleComposerMedia = (mediaId: string) => AppMessage.ToggledComposerMedia({ mediaId });
const onLoadMoreComposerMedia = AppMessage.LoadedMoreComposerMedia();
const onLoadMorePublishPosts = AppMessage.LoadedMorePublishPosts();
const onLoadMoreMediaAssets = AppMessage.LoadedMoreMediaAssets();
const onLoadMoreAnalyticsRows = AppMessage.LoadedMoreAnalyticsRows();
const onAttachMediaToComposer = (assetId: string) =>
  AppMessage.AttachedMediaToComposer({ assetId });
const onDeleteMediaAsset = (assetId: string) => AppMessage.DeletedMediaAsset({ assetId });
const onUpdateMediaAltText = (assetId: string, altText: string) =>
  AppMessage.UpdatedMediaAltText({ altText, assetId });

/** Renders the active route body inside the rounded-2xl workspace canvas. */
export const renderMainWorkspaceRoute = (h: Html.H<AppMessage>, ctx: WorkspaceRenderContext) => {
  const { model, workspace } = ctx;
  const composerOpen = model.route._tag === "PublishNew" || model.route._tag === "PublishPost";

  const renderPublishContent = () => {
    const activeTikTok = resolveActiveTikTokCreatorInfo(model, workspace, model.composerDraft);

    return PublishView(h, {
      activeFilterCategory: model.activeFilterCategory,
      calendarPeriodOffset: model.calendarPeriodOffset,
      calendarRange: model.calendarRange,
      composer: {
        connections: activeConnections(workspace),
        draft: model.composerDraft,
        mediaAssets: workspace.mediaAssets,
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
        previewPlatform: model.composerPreviewPlatform,
        savedNotice: model.composerSavedNotice,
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
        xLinkPostsBlockedOnCloud: isXLinkPostBlocked({
          billingEnabled: model.serverBillingEnabled ?? workspace.planTier !== "selfHosted",
          tier: workspace.planTier,
          xBillingMode: workspace.xBillingMode,
        }),
        xPostsUnavailableOnPlan: isXPostingUnavailableOnPlan({
          billingEnabled: model.serverBillingEnabled ?? workspace.planTier !== "selfHosted",
          tier: workspace.planTier,
          xBillingMode: workspace.xBillingMode,
        }),
        youtubeFirstCommentEnabled:
          model.oauthProviders?.social.youtube.firstCommentEnabled ?? false,
      },
      composerOpen,
      density: model.publishDensity,
      displayProps: model.publishDisplayProps,
      filterQuery: model.filterPopoverQuery,
      onAddQueueSlot: AppMessage.AddedQueueSlot(),
      onBackFilterCategory: AppMessage.BackedFilterCategory(),
      onBoostPost: publishRowActions.onBoostPost,
      onCalendarStep,
      onChangeDensity: (density) => AppMessage.ChangedPublishDensity({ density }),
      onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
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
      onOpenFilterCategory: (categoryId) => AppMessage.OpenedFilterCategory({ categoryId }),
      onOpenPost: publishRowActions.onOpenPost,
      onRemoveQueueSlot: (dayOfWeek, time) => AppMessage.RemovedQueueSlot({ dayOfWeek, time }),
      onRequestComposerDismiss: AppMessage.RequestedComposerDismiss(),
      onResetDisplay: AppMessage.ResetPublishDisplay(),
      onRetryFailedPost: publishRowActions.onRetryFailedPost,
      ...(publishRowActions.onReviewPost !== undefined
        ? { onReviewPost: publishRowActions.onReviewPost }
        : {}),
      onRevokeReviewBatch: (reviewBatchId) => AppMessage.RevokedReviewBatch({ reviewBatchId }),
      onSelectCalendarRange: (range) => AppMessage.ChangedCalendarRange({ range }),
      onSelectViewMode: (view) => AppMessage.ChangedPublishViewMode({ view }),
      onShareReviewBatch: AppMessage.OpenedReviewBatchPreview(),
      onToggleDisplayProp: (propId) => AppMessage.ToggledPublishDisplayProp({ propId }),
      onToggleFilterBarMenu: (menu: PealFilterBarMenu) => AppMessage.ToggledFilterBarMenu({ menu }),
      onToggleRowMenu: publishRowActions.onToggleRowMenu,
      onToggleShowPublished: (show) => AppMessage.ToggledPublishShowPublished({ show }),
      openFilterBarMenu: model.openFilterBarMenu,
      openRowMenuId: model.openRowMenuId,
      pinnedPostId: model.pinnedPublishPostId,
      platformFilter: model.publishPlatformFilter,
      posts: workspace.posts,
      queueSlotDayDraft: model.queueSlotDayDraft,
      queueSlotTimeDraft: model.queueSlotTimeDraft,
      queueSlots: workspace.queueSlots ?? EMPTY_QUEUE_SLOTS,
      reviewBatches: workspace.reviewBatches ?? EMPTY_REVIEW_BATCHES,
      reviewMedia: workspace.reviewMedia ?? EMPTY_MEDIA_ASSETS,
      rowActions: publishRowActions,
      searchQuery: model.publishSearchQuery,
      showPublished: model.publishShowPublished,
      sort: model.publishSort,
      statusFilter: model.publishStatusFilter,
      timezone: workspace.timezone,
      useCurrentDate: isLiveMutating(model),
      viewMode: model.publishViewMode,
      visibleCount: model.publishVisibleCount,
    });
  };

  const renderOverview = () =>
    OverviewView(h, {
      onOpenAds: AppMessage.NavigatedToSection({ section: "ads" }),
      onOpenAnalytics: AppMessage.NavigatedToSection({ section: "analytics" }),
      onOpenConnections: AppMessage.NavigatedToSettings({ page: "connections" }),
      onOpenPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
      onOpenPublish: AppMessage.NavigatedToSection({ section: "publish" }),
      onOpenPublishQueue: AppMessage.ChangedPublishViewMode({ view: "queue" }),
      onOpenSecurity: AppMessage.NavigatedToSettings({ page: "security" }),
      onRevokeReviewBatch: (reviewBatchId) => AppMessage.RevokedReviewBatch({ reviewBatchId }),
      workspace,
    });

  const renderSettings = () => renderSettingsRoute(h, ctx);

  return AppRoute.match(model.route, {
    AccountSettings: renderSettings,
    AccountSettingsAppearance: renderSettings,
    AccountSettingsNotifications: renderSettings,
    AccountSettingsSecurity: renderSettings,
    Ads: () =>
      AdsView(h, {
        accounts: workspace.adAccounts,
        activeMetric: model.adsMetric,
        activeTab: model.adsTab,
        boostPost:
          model.boostPostId === null
            ? null
            : (workspace.posts.find((post) => post.id === model.boostPostId) ?? null),
        campaigns: workspace.adCampaigns,
        chartRange: model.chartRange,
        dailyCapDrafts: model.adDailyCapDrafts,
        hoveredChartIndex: model.hoveredChartIndex,
        isDemoMode: model.isDemoMode || workspace.sampleDataActive,
        monthlyCeilingDrafts: model.adMonthlyCeilingDrafts,
        onApproveProposal: (proposalId) => AppMessage.ApprovedAdProposal({ proposalId }),
        onChangeAccountDailyCap: (accountId, dollars) =>
          AppMessage.ChangedAdAccountDailyCap({ accountId, dollars }),
        onChangeAccountMonthlyCeiling: (accountId, dollars) =>
          AppMessage.ChangedAdAccountMonthlyCeiling({ accountId, dollars }),
        onConnectAdNetwork: (network) => AppMessage.StartedAdOAuth({ network }),
        onCreateBoostProposal: (postId) => AppMessage.CreatedBoostProposal({ postId }),
        onDisconnectAdAccount: (accountId) => AppMessage.DisconnectedAdAccount({ accountId }),
        onDismissBoostPrompt: AppMessage.DismissedBoostPrompt(),
        onHoverChartPoint: (index) => AppMessage.HoveredChartPoint({ index }),
        onRejectProposal: (proposalId) => AppMessage.RejectedAdProposal({ proposalId }),
        onRollbackProposal: (proposalId) => AppMessage.RolledBackAdProposal({ proposalId }),
        onSaveAccountCaps: (accountId) => AppMessage.SavedAdAccountCaps({ accountId }),
        onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
        onSelectMetric: (metric) => AppMessage.ChangedAdsMetric({ metric }),
        onSelectTab: (tab) => AppMessage.ChangedAdsTab({ tab }),
        onToggleAccountWrites: (accountId, enableWrites) =>
          AppMessage.ToggledAdAccountWrites({ accountId, enableWrites }),
        proposals: workspace.changeProposals,
        tiktokAdsConfigured: isTikTokAdsConfigured(model.oauthProviders),
      }),
    Analytics: () => {
      const filteredOrganicMetrics =
        model.analyticsOriginFilter === "all"
          ? workspace.organicMetrics
          : workspace.organicMetrics.filter((row) => row.origin === model.analyticsOriginFilter);

      return AnalyticsView(h, {
        activeMetric: model.analyticsMetric,
        chartRange: model.chartRange,
        csvCopied: model.copiedFieldId === "analytics-csv",
        csvPreviewOpen: model.analyticsCsvOpen,
        hoveredChartIndex: model.hoveredChartIndex,
        isDemoMode: model.isDemoMode || workspace.sampleDataActive,
        metrics: workspace.organicMetrics,
        onCopyCsv: AppMessage.CopiedValue({
          fieldId: "analytics-csv",
          label: "Organic CSV",
          value: model.analyticsCsvOpen ? buildOrganicCsv(filteredOrganicMetrics) : "",
        }),
        onDownloadCsv: AppMessage.DownloadedAnalyticsCsv(),
        onHoverChartPoint: (index) => AppMessage.HoveredChartPoint({ index }),
        onLoadMore: onLoadMoreAnalyticsRows,
        onOpenConnections: AppMessage.NavigatedToSettings({ page: "connections" }),
        onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
        onSelectMetric: (metric) => AppMessage.ChangedAnalyticsMetric({ metric }),
        onSelectOriginFilter: (filter) => AppMessage.ChangedAnalyticsOriginFilter({ filter }),
        onToggleCsvPreview: AppMessage.ToggledAnalyticsCsvPreview(),
        originFilter: model.analyticsOriginFilter,
        visibleCount: model.analyticsVisibleCount,
      });
    },
    Connect: () => null,
    Demo: renderOverview,
    Index: renderOverview,
    Invite: () => null,
    Login: () => null,
    Media: () =>
      MediaView(h, {
        activeFilter: model.mediaFilter,
        activeFilterCategory: model.activeFilterCategory,
        assets: workspace.mediaAssets,
        displayProps: model.mediaDisplayProps,
        filterQuery: model.filterPopoverQuery,
        layout: model.mediaLayout,
        onAttachToComposer: onAttachMediaToComposer,
        onBackFilterCategory: AppMessage.BackedFilterCategory(),
        onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
        onChangeLayout: (layout) => AppMessage.ChangedMediaLayout({ layout }),
        onChangeSearch: (query) => AppMessage.ChangedMediaSearch({ query }),
        onChangeSort: (sort) => AppMessage.ChangedMediaSort({ sort }),
        onClearFilters: AppMessage.ClearedMediaFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onDeleteAsset: onDeleteMediaAsset,
        onLoadMore: onLoadMoreMediaAssets,
        onOpenFilterCategory: (categoryId) => AppMessage.OpenedFilterCategory({ categoryId }),
        onOpenUploadModal: AppMessage.OpenedModal({ modal: "uploadMedia" }),
        onResetDisplay: AppMessage.ResetMediaDisplay(),
        onSelectFilter: (filter) => AppMessage.ChangedMediaFilter({ filter }),
        onToggleDisplayProp: (propId) => AppMessage.ToggledMediaDisplayProp({ propId }),
        onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
        onUpdateAltText: onUpdateMediaAltText,
        openFilterBarMenu: model.openFilterBarMenu,
        pinnedAssetId: model.pinnedMediaAssetId,
        searchQuery: model.mediaSearch,
        sort: model.mediaSort,
        visibleCount: model.mediaVisibleCount,
      }),
    NotFound: () =>
      PealCard(h, {
        action: [
          PealButton(h, {
            children: ["Return to overview"],
            onPress: AppMessage.NavigatedToSection({ section: "overview" }),
            size: "sm",
            variant: "primary",
          }),
        ],
        children: [
          h.p
            .class("text-sm text-gray-500 dark:text-obsidian-400")
            .children("Check the URL or use the sidebar to return to your workspace."),
        ],
        title: "Route not found",
      }),
    OAuthConsent: () => null,
    OnboardingWelcome: () => null,
    Publish: renderPublishContent,
    PublishNew: renderPublishContent,
    PublishPost: renderPublishContent,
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
export const renderWorkspaceModals = (h: Html.H<AppMessage>, ctx: WorkspaceRenderContext) => {
  const { model, runtimeHostPrefix, workspace } = ctx;

  return AppModals(h, {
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
    deleteWorkspacePhrase: model.deleteWorkspacePhrase,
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
    onChangeDeleteWorkspacePhrase: (value) => AppMessage.ChangedDeleteWorkspacePhrase({ value }),
    onChangeDeleteWorkspaceSlug: (value) => AppMessage.ChangedDeleteWorkspaceSlug({ value }),
    onChangeInviteEmail: (email) => AppMessage.ChangedInviteEmail({ email }),
    onChangeInviteRole: (role) => AppMessage.ChangedInviteRole({ role }),
    onChangeNewWorkspaceName: (name) => AppMessage.ChangedNewWorkspaceName({ name }),
    onChangeNewWorkspaceSlug: (slug) => AppMessage.ChangedNewWorkspaceSlug({ slug }),
    onChangeOAuthAppName: (name) => AppMessage.ChangedNewOAuthAppName({ name }),
    onChangeOAuthRedirectUri: (uri) => AppMessage.ChangedNewOAuthRedirectUri({ uri }),
    onChangeTwoFactorSetupCode: (value) => AppMessage.ChangedTwoFactorSetupCode({ value }),
    onChangeUploadAltText: (value) => AppMessage.ChangedUploadAltText({ value }),
    onChangeUploadFilename: (value) => AppMessage.ChangedUploadFilename({ value }),
    onChangeUploadMediaType: (contentType) => AppMessage.ChangedUploadMediaType({ contentType }),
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
    onCopyValue: (fieldId, label, value) => AppMessage.CopiedValue({ fieldId, label, value }),
    onOpenClientConnectPreview: AppMessage.OpenedClientConnectPreview(),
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
    uploadMediaType: model.uploadMediaType,
    webhookEvents: model.newWebhookEvents,
    webhookUrl: model.newWebhookUrl,
    withdrawConsumerEmail: model.withdrawConsumerEmail,
    withdrawConsumerName: model.withdrawConsumerName,
    withdrawError: model.withdrawError,
    workspace,
  });
};
