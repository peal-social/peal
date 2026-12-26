import type { PealNavItem, PealSettingsNavItem } from "@peal/ui/app";
import { AppShell, cx, PealCommandPalette, PealToastStack } from "@peal/ui/app";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Head, Router, Subscription } from "effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "effect/ui/html";
import {
  hostDisplayForRuntime,
  isLiveBrowserSession,
  mcpEndpointForRuntime,
  setActiveBackendWorkspaceId,
} from "./api/PealBackendClient.ts";
import { LoadPublicConnectCommand } from "./app/AppCommands.ts";
import {
  activeWorkspaceOf,
  allApiKeyScopes,
  AppNavigation,
  isDemoRoute,
  isSettingsRoute,
  navIdOfRoute,
  pageDescriptionOfRoute,
  pageTitleOfRoute,
  planBadgeLabel,
  planShortName,
  postToDraft,
  settingsNavIdOfRoute,
  syncSnapshotWorkspace,
} from "./app/AppHelpers.ts";
import { adsHandlers } from "./app/handlers/ads.ts";
import { authHandlers } from "./app/handlers/auth.ts";
import { chromeHandlers } from "./app/handlers/chrome.ts";
import { connectionsHandlers } from "./app/handlers/connections.ts";
import { enterpriseHandlers } from "./app/handlers/enterprise.ts";
import { mediaHandlers } from "./app/handlers/media.ts";
import { oauthGrantHandlers, oauthSubscriptions } from "./app/handlers/oauthGrants.ts";
import {
  analyticsUserIdOf,
  effectiveAnalyticsConsentOf,
  privacyHandlers,
} from "./app/handlers/privacy.ts";
import { publishHandlers } from "./app/handlers/publish.ts";
import {
  AppMessage,
  AppModel,
  extractPendingOAuthQueryFromWindow,
  isLiveMutating,
  keyboardSubscriptionFor,
  makeSessionHydrateCommand,
  loadPublicReviewCmd,
  mapPublicConnectPayload,
  readBrowserSearchParams,
  readSignInReply,
  readInitialSystemDark,
} from "./app/handlers/shared.ts";
import { workspaceHandlers } from "./app/handlers/workspace.ts";
import { DEFAULT_LIST_PAGE_SIZE } from "./app/ListWindow.ts";
import { buildAppCommandItems } from "./app/views/AppCommandItems.ts";
import { renderStandaloneView } from "./app/views/AppStandaloneViews.ts";
import {
  buildHeaderActions,
  renderMainWorkspaceRoute,
  renderWorkspaceModals,
} from "./app/views/AppWorkspaceRouter.ts";
import { makeDefaultComposerDraft } from "./features/composer/ComposerView.ts";
import { defaultMediaDisplayProps } from "./features/media/MediaView.ts";
import {
  buildOnboardingMcpSnippet,
  OnboardingBanner,
} from "./features/onboarding/OnboardingBanner.ts";
import { AnalyticsConsentBanner } from "./features/privacy/AnalyticsConsentBanner.ts";
import type { PublishViewMode } from "./features/publish/PublishView.ts";
import { defaultPublishDisplayProps } from "./features/publish/PublishView.ts";
import { defaultDevLogsDisplayProps } from "./features/settings/DeveloperSettingsViews.ts";
import { defaultWebhookEvents } from "./features/settings/WebhookEventCatalog.ts";
import {
  defaultAuditDisplayProps,
  defaultConnectionsDisplayProps,
  defaultMembersDisplayProps,
} from "./features/settings/WorkspaceSettingsViews.ts";
import {
  readDefaultWorkspaceSlug,
  readOnboardingRole,
  readThemePreference,
  syncDocumentThemeClass,
} from "./persistence/AppPersistence.ts";
import { AppRoute } from "./routes.ts";
import { workspaceAddressOf } from "./state/WorkspaceAddress.ts";
import type { WorkspaceSnapshot } from "./state/WorkspaceData.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "./state/WorkspaceData.ts";
import { postHogWhileGranted, watchAnalyticsConsent } from "./telemetry/AnalyticsConsent.ts";
import { captureAppPageview } from "./telemetry/PostHogClient.ts";

export { AppMessage };

const isOnboardingBannerVisible = (
  route: AppRoute,
  sampleDataActive: boolean,
  isDemoMode: boolean,
): boolean => {
  const showBannerRoute =
    route._tag === "Demo" ||
    route._tag === "WorkspaceIndex" ||
    route._tag === "Publish" ||
    route._tag === "PublishNew" ||
    route._tag === "PublishPost" ||
    route._tag === "Index";

  return showBannerRoute && (sampleDataActive || isDemoMode);
};

const shouldShowAnalyticsConsentBanner = (model: AppModel): boolean =>
  effectiveAnalyticsConsentOf(model) === "undecided" && !model.isDemoMode;

/**
 * Root Peal Effect UI application component:
 * Inset dashboard shell, Overview widget dashboard, unified Publish (List / Calendar / Queue)
 * + Composer drawer, full `@alchemy.run/domain` + Better Auth live bindings, isolated `/demo` sandbox,
 * and modular view architecture.
 */
export const App = Html.component({
  message: AppMessage,
  model: AppModel,
  name: "PealApp",
  props: Schema.Struct({ route: AppRoute }),
  queries: {
    persistedWorkspace: {
      args: ({ model }) => ({ workspaceId: model.snapshot.activeWorkspaceId }),
      query: WorkspaceSnapshotQuery,
    },
  },
}).make({
  head: () => [Head.titleTemplate((title) => `${title} · Peal`), HtmlHead.lang("en")],
  init: ($) => {
    const initialRoute = $.props.route;
    const liveBrowser = isLiveBrowserSession();
    const demoMode = isDemoRoute(initialRoute);
    const onboardingRole = readOnboardingRole();
    const defaultSlug = readDefaultWorkspaceSlug(undefined, liveBrowser ? "" : "northstar");
    const theme = readThemePreference();
    const initialSystemDark = readInitialSystemDark();
    syncDocumentThemeClass(theme, initialSystemDark);

    if (liveBrowser) {
      captureAppPageview(AppRoute.printPath(initialRoute));
    }

    let initialSnapshot: WorkspaceSnapshot;
    if (demoMode) {
      initialSnapshot = makeDemoWorkspaceSnapshot();
    } else if (liveBrowser) {
      initialSnapshot = makeEmptyWorkspaceSnapshot();
    } else {
      const sample = makeInitialWorkspaceSnapshot();
      initialSnapshot = {
        ...sample,
        account: {
          ...sample.account,
          defaultWorkspaceSlug: defaultSlug || sample.account.defaultWorkspaceSlug,
        },
      };
    }

    const syncedSnapshot = syncSnapshotWorkspace(initialSnapshot, initialRoute);
    const activeWorkspace = activeWorkspaceOf(syncedSnapshot);
    const { account } = syncedSnapshot;

    const initialPost =
      initialRoute._tag === "PublishPost"
        ? activeWorkspace.posts.find((post) => post.id === initialRoute.params.postId)
        : undefined;
    const initialPublishView: PublishViewMode =
      initialRoute._tag === "Publish" && initialRoute.search.view !== undefined
        ? initialRoute.search.view
        : "list";

    const signInReply = readSignInReply(
      liveBrowser ? readBrowserSearchParams() : new URLSearchParams(),
    );
    const pendingOAuthQuery = liveBrowser ? extractPendingOAuthQueryFromWindow() : "";

    const initialToasts: {
      readonly description?: string;
      readonly id: string;
      readonly title: string;
      readonly tone: "success" | "info" | "warning" | "danger";
    }[] = [];
    if (liveBrowser) {
      const params = readBrowserSearchParams();
      const connected = params.get("connected");
      const oauthError = params.get("oauth_error");
      const checkout = params.get("checkout");
      if (oauthError !== null && oauthError.length > 0) {
        const providerHint = connected !== null && connected.length > 0 ? ` (${connected})` : "";
        const errorDetail =
          oauthError === "invalid_scope_error"
            ? "The provider rejected the requested OAuth scopes (invalid_scope_error). Verify the app's approved scopes or use the personal profile option."
            : oauthError;
        initialToasts.push({
          description: errorDetail,
          id: "toast_oauth_error",
          title: `OAuth connection did not complete${providerHint}`,
          tone: "danger",
        });
      } else if (connected !== null && connected.length > 0) {
        initialToasts.push({
          id: "toast_oauth_connected",
          title: `Connected ${connected} account`,
          tone: "success",
        });
      } else if (checkout === "success") {
        initialToasts.push({
          id: "toast_checkout_ok",
          title: "Subscription updated via Stripe",
          tone: "success",
        });
      } else if (checkout === "cancelled") {
        initialToasts.push({
          id: "toast_checkout_cancel",
          title: "Checkout cancelled",
          tone: "info",
        });
      }
    }

    const initialComposerDraft =
      initialPost !== undefined
        ? postToDraft(initialPost, activeWorkspace.timezone, activeWorkspace.mediaAssets)
        : makeDefaultComposerDraft(activeWorkspace.connections, activeWorkspace.timezone);

    const initialModel: AppModel = {
      accountDeleted: false,
      acctAvatarDraft: account.avatarInitials,
      acctDefaultWorkspaceDraft: account.defaultWorkspaceSlug,
      acctEmailDraft: account.email,
      acctMfaPasswordDraft: "",
      acctNameDraft: account.name,
      activeFilterCategory: null,
      activeModal: "none",
      adDailyCapDrafts: {},
      adMonthlyCeilingDrafts: {},
      adsMetric: "spend",
      adsTab: "overview",
      analyticsConsent: "unavailable",
      analyticsConsentUserId: null,
      analyticsCsvOpen: false,
      analyticsMetric: "impressions",
      analyticsOriginFilter: "all",
      analyticsVisibleCount: DEFAULT_LIST_PAGE_SIZE,
      apiKeyPreset: "all",
      apiKeyScopes: [...allApiKeyScopes],
      auditCategory: "all",
      auditDisplayProps: [...defaultAuditDisplayProps],
      auditSearch: "",
      auditSort: "newest",
      authEmail: "",
      authError: signInReply.authError,
      authName: "",
      authNotice: signInReply.authNotice,
      authPassword: "",
      authSamlDomain: demoMode ? activeWorkspace.samlSso.domain : "",
      authStatus: liveBrowser && !demoMode ? "checking" : "authenticated",
      authSubmitting: false,
      authTermsAccepted: false,
      authTwoFactorCode: "",
      authTwoFactorRequired: false,
      authTwoFactorTrustDevice: false,
      authTwoFactorUseBackup: false,
      blueskyAppPassword: "",
      blueskyIdentifier: "",
      boostPostId: null,
      browserOnline: true,
      byoXClientIdDraft: activeWorkspace.byoXAppClientId ?? "",
      byoXClientSecretDraft: "",
      calendarPeriodOffset: 0,
      calendarRange: "week",
      chartRange: "14d",
      checkoutConfirmTier: "pro",
      checkoutTermsAccepted: false,
      commandPaletteOpen: false,
      commandQuery: "",
      composerBaselineDraft: initialComposerDraft,
      composerDraft: initialComposerDraft,
      composerMediaVisibleCount: DEFAULT_LIST_PAGE_SIZE,
      composerPreviewPlatform: initialPost?.platforms[0] ?? null,
      composerSavedNotice: null,
      composerThreadsPlaceQuery: "",
      composerThreadsPlaces: [],
      composerThreadsPlacesFor: null,
      composerThreadsPlacesError: null,
      composerThreadsPlacesStatus: "idle" as const,
      composerTikTokCreatorInfo: null,
      composerTikTokCreatorInfoAccountId: null,
      composerTikTokCreatorInfoError: null,
      composerTikTokCreatorInfoStatus: "idle" as const,
      connectionsDisplayProps: [...defaultConnectionsDisplayProps],
      connectionsHealthFilter: "all",
      connectionsOnlyExpiring: false,
      connectionsPlatformFilter: "all",
      connectionsSearch: "",
      connectionsSort: "name",
      copiedFieldId: null,
      deleteAccountConfirm: "",
      deleteAccountPassword: "",
      deleteWorkspacePhrase: "",
      deleteWorkspaceSlugConfirm: "",
      keepAccountsTier: "free",
      keptAccountIds: [],
      withdrawConsumerEmail: "",
      withdrawConsumerName: "",
      withdrawError: null,
      devLogKindFilter: "all",
      devLogSearch: "",
      devLogSort: "newest",
      devLogStatusFilter: "all",
      devLogsDisplayProps: [...defaultDevLogsDisplayProps],
      devLogsShowChart: true,
      erasureCompleted: false,
      expandedDevLogId: null,
      filterPopoverQuery: "",
      githubAuthEnabled: false,
      googleAuthEnabled: false,
      hoveredChartIndex: null,
      identityMediaMenuOpen: false,
      inviteEmail: "",
      inviteRole: "editor",
      isDemoMode: demoMode,
      mcpClientTab: "claude",
      mcpSnippetOpen: false,
      mediaDisplayProps: [...defaultMediaDisplayProps],
      mediaFilter: "all",
      mediaLayout: "grid",
      mediaSearch: "",
      mediaSort: "name",
      mediaVisibleCount: DEFAULT_LIST_PAGE_SIZE,
      membersDisplayProps: [...defaultMembersDisplayProps],
      membersRoleFilter: "all",
      membersSearch: "",
      membersSort: "name",
      membersTab: "members",
      mobileMenuOpen: false,
      modalSubmitting: false,
      newApiKeyName: "",
      newOAuthAppName: "",
      newOAuthRedirectUri: "",
      newWebhookEvents: [...defaultWebhookEvents],
      newWebhookUrl: "",
      newWorkspaceName: "",
      newWorkspaceSlug: "",
      nextSeq: 100,
      oauthConsentDetails: null,
      oauthConsentWorkspaceId: "",
      oauthGrants: null,
      oauthProviders: null,
      onboardingRole,
      onboardingWorkspaceName: "",
      openFilterBarMenu: null,
      openRowMenuId: null,
      pendingMfaBackupCodes: [],
      pendingMfaTotpUri: "",
      pendingOAuthQuery,
      pinnedMediaAssetId: null,
      pinnedPublishPostId: null,
      publicConnect:
        liveBrowser && initialRoute._tag === "Connect"
          ? {
              allowedAdNetworks: [],
              allowedPlatforms: [],
              connectedAdNetworks: [],
              connectedPlatforms: [],
              error: null,
              label: "Client Connect",
              loading: true,
              token: initialRoute.params.token,
            }
          : null,
      publicReview:
        liveBrowser && initialRoute._tag === "Review"
          ? {
              decisions: [],
              error: null,
              loading: true,
              posts: [],
              reviewBatchId: "",
              title: "Post Review",
              token: initialRoute.params.token,
            }
          : null,
      publishDensity: "cards",
      publishDisplayProps: [...defaultPublishDisplayProps],
      publishPlatformFilter: "all",
      publishSearchQuery: "",
      publishShowPublished: true,
      publishSort: "soonest",
      publishStatusFilter: "all",
      publishViewMode: initialPublishView,
      publishVisibleCount: DEFAULT_LIST_PAGE_SIZE,
      queueSlotDayDraft: 1,
      queueSlotTimeDraft: "09:00",
      recoveryCodes: [],
      revealTokenLabel: "API key",
      revealTokenValue: "",
      reviewCommentDrafts: {},
      reviewerName: "",
      route: initialRoute,
      samlCertificateDraft: activeWorkspace.samlSso.certificate ?? "",
      samlDomainDraft: activeWorkspace.samlSso.domain,
      samlEntryPointDraft: activeWorkspace.samlSso.entryPoint ?? "",
      samlIssuerDraft: activeWorkspace.samlSso.issuer ?? "",
      samlMetadataUrlDraft: activeWorkspace.samlSso.metadataUrl,
      samlVerifyingDomain: false,
      samlVerifyingDomainWorkspaceId: null,
      savingComposerWorkspaceId: null,
      serverBillingEnabled: null,
      sessionEpoch: 0,
      sessionError: null,
      snapshot: syncedSnapshot,
      staleWorkspaceIds: [],
      submittingModalWorkspaceId: null,
      systemDark: initialSystemDark,
      theme,
      toasts: initialToasts,
      twoFactorSetupCode: "",
      twoFactorSetupError: null,
      uploadAltText: "",
      uploadFilename: "",
      uploadMediaType: "image/jpeg",
      userMenuOpen: false,
      welcomeHelpOpen: false,
      welcomeSwitchNotice: false,
      workspaceHydrationSeq: {},
      workspaceMenuOpen: false,
      wsLogoColorDraft: activeWorkspace.logoColor,
      wsNameDraft: activeWorkspace.name,
      wsSlugDraft: activeWorkspace.slug,
      wsTimezoneDraft: activeWorkspace.timezone,
    };

    if (demoMode) {
      setActiveBackendWorkspaceId("");
    } else if (activeWorkspace.id.length > 0) {
      setActiveBackendWorkspaceId(activeWorkspace.id);
    }

    const startupCommands = [];
    const isPublicVisitorRoute = initialRoute._tag === "Review" || initialRoute._tag === "Connect";
    if (liveBrowser && !demoMode && !isPublicVisitorRoute) {
      startupCommands.push(makeSessionHydrateCommand(initialModel.sessionEpoch));
    }

    if (liveBrowser && initialRoute._tag === "Review") {
      const token = initialRoute.params.token;
      startupCommands.push(loadPublicReviewCmd(token));
    }

    if (liveBrowser && initialRoute._tag === "Connect") {
      const token = initialRoute.params.token;
      startupCommands.push(
        LoadPublicConnectCommand.make({ token }).pipe(
          Command.map(({ billingEnabled, link, oauthProviders }) =>
            link.ok
              ? AppMessage.PublicConnectLoaded(
                  mapPublicConnectPayload(token, link.data, oauthProviders, billingEnabled),
                )
              : AppMessage.PublicConnectLoaded({
                  allowedAdNetworks: [],
                  allowedPlatforms: [],
                  ...(billingEnabled !== undefined ? { billingEnabled } : {}),
                  error: link.error,
                  label: "Client Connect",
                  oauthProviders,
                  ok: false,
                  token,
                }),
          ),
        ),
      );
    }

    if (!liveBrowser && initialRoute._tag === "Index") {
      startupCommands.push(
        (onboardingRole === null
          ? AppNavigation.OnboardingWelcome.replace()
          : AppNavigation.WorkspaceIndex.replace({
              params: { workspace: defaultSlug || "northstar" },
            })
        ).pipe(Command.asNoop),
      );
    }

    return startupCommands.length > 0
      ? $.set(initialModel).run(...startupCommands)
      : $.set(initialModel);
  },
  subscriptions: ({ model }) => {
    const analyticsUserId = analyticsUserIdOf(model);

    return [
      Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
      HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", (dark) =>
        AppMessage.ChangedSystemTheme({ dark }),
      ),
      HtmlSubscription.onConnectivity((online) => AppMessage.ChangedConnectivity({ online })),
      model.toasts[0] !== undefined &&
        isLiveBrowserSession() &&
        Subscription.make("toastAutoDismiss", model.toasts[0].id, (toastId) =>
          Stream.fromEffect(
            Effect.sleep("4.5 seconds").pipe(Effect.as(AppMessage.DismissedToast({ id: toastId }))),
          ),
        ),
      analyticsUserId !== null &&
        Subscription.make("analyticsConsent", analyticsUserId, (userId) =>
          watchAnalyticsConsent(userId).pipe(
            Stream.map((consent) => AppMessage.ResolvedAnalyticsConsent({ consent, userId })),
          ),
        ),
      analyticsUserId !== null &&
        model.analyticsConsent === "granted" &&
        model.analyticsConsentUserId === analyticsUserId &&
        Subscription.make("postHog", analyticsUserId, () => postHogWhileGranted),
      keyboardSubscriptionFor(model),
      ...oauthSubscriptions(model),
    ];
  },
  update: {
    ...adsHandlers,
    ...authHandlers,
    ...chromeHandlers,
    ...connectionsHandlers,
    ...enterpriseHandlers,
    ...mediaHandlers,
    ...oauthGrantHandlers,
    ...privacyHandlers,
    ...publishHandlers,
    ...workspaceHandlers,
  },
  view: (h, model) => {
    const workspace = activeWorkspaceOf(model.snapshot);
    const { account } = model.snapshot;
    const isDark = model.theme === "dark" || (model.theme === "system" && model.systemDark);

    const standalone = renderStandaloneView(h, model, workspace, isDark);
    if (standalone !== null) {
      return standalone;
    }

    const runtimeMcpUrl = mcpEndpointForRuntime();
    const runtimeHostPrefix = `${hostDisplayForRuntime()}/`;
    const activeNav = navIdOfRoute(model.route);
    const activeSettingsNav = settingsNavIdOfRoute(model.route);
    const sidebarMode = isSettingsRoute(model.route)
      ? ("settings" as const)
      : ("workspace" as const);
    const pageTitle = pageTitleOfRoute(model.route);
    const pendingChanges = workspace.changeProposals.filter(
      (proposal) => proposal.status === "pendingApproval",
    ).length;
    const expiringConnections = workspace.connections.filter(
      (connection) => connection.health !== "connected",
    ).length;

    const workspaceAddress = workspaceAddressOf(model.snapshot, workspace);
    const overviewHref =
      workspaceAddress === "demo"
        ? AppRoute.Demo.href()
        : AppRoute.WorkspaceIndex.href({ params: { workspace: workspaceAddress } });

    const navItems: readonly PealNavItem[] = [
      {
        href: overviewHref,
        id: "overview",
        label: "Overview",
      },
      {
        ...(workspace.posts.length > 0 ? { badge: String(workspace.posts.length) } : {}),
        href: AppRoute.Publish.href({ params: { workspace: workspaceAddress } }),
        id: "publish",
        label: "Publish",
      },
      {
        ...(workspace.mediaAssets.length > 0
          ? { badge: String(workspace.mediaAssets.length) }
          : {}),
        href: AppRoute.Media.href({ params: { workspace: workspaceAddress } }),
        id: "media",
        label: "Media",
      },
      {
        href: AppRoute.Analytics.href({ params: { workspace: workspaceAddress } }),
        id: "analytics",
        label: "Analytics",
      },
      {
        ...(pendingChanges > 0 ? { badge: String(pendingChanges) } : {}),
        href: AppRoute.Ads.href({ params: { workspace: workspaceAddress } }),
        id: "ads",
        label: "Ads",
      },
      {
        href: AppRoute.SettingsGeneral.href({ params: { workspace: workspaceAddress } }),
        id: "settings",
        label: "Settings",
      },
    ];

    const settingsNavItems: readonly PealSettingsNavItem[] = [
      {
        group: "Workspace",
        href: AppRoute.SettingsGeneral.href({ params: { workspace: workspaceAddress } }),
        id: "general",
        label: "General",
      },
      {
        ...(expiringConnections > 0 ? { badge: String(expiringConnections) } : {}),
        group: "Workspace",
        href: AppRoute.SettingsConnections.href({ params: { workspace: workspaceAddress } }),
        id: "connections",
        label: "Connections",
      },
      {
        group: "Workspace",
        href: AppRoute.SettingsMembers.href({ params: { workspace: workspaceAddress } }),
        id: "members",
        label: "Members",
      },
      {
        group: "Workspace",
        href: AppRoute.SettingsBilling.href({ params: { workspace: workspaceAddress } }),
        id: "billing",
        label: "Billing",
      },
      {
        group: "Workspace",
        href: AppRoute.SettingsSecurity.href({ params: { workspace: workspaceAddress } }),
        id: "security",
        label: "Security",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsApiKeys.href({ params: { workspace: workspaceAddress } }),
        id: "apiKeys",
        label: "API Keys",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsOAuthApps.href({ params: { workspace: workspaceAddress } }),
        id: "oauthApps",
        label: "OAuth",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsMcp.href({ params: { workspace: workspaceAddress } }),
        id: "mcp",
        label: "MCP",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsWebhooks.href({ params: { workspace: workspaceAddress } }),
        id: "webhooks",
        label: "Webhooks",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsLogs.href({ params: { workspace: workspaceAddress } }),
        id: "logs",
        label: "Logs",
      },
      {
        group: "Account",
        href: AppRoute.AccountSettings.href(),
        id: "accountGeneral",
        label: "General",
      },
      {
        group: "Account",
        href: AppRoute.AccountSettingsSecurity.href(),
        id: "accountSecurity",
        label: "Security",
      },
      {
        group: "Account",
        href: AppRoute.AccountSettingsAppearance.href(),
        id: "accountAppearance",
        label: "Appearance",
      },
      ...(!isLiveMutating(model)
        ? [
            {
              group: "Account",
              href: AppRoute.AccountSettingsNotifications.href(),
              id: "accountNotifications",
              label: "Notifications",
            } satisfies PealSettingsNavItem,
          ]
        : []),
    ];

    const ctx = { model, runtimeHostPrefix, runtimeMcpUrl, workspace };

    return h.div.class(cx("min-h-screen", isDark && "dark")).children(
      AppShell(h, {
        activeNav,
        activeSettingsNav,
        activeWorkspace: {
          id: workspace.id,
          logoColor: workspace.logoColor,
          logoInitials: workspace.logoInitials,
          memberCount: workspace.members.length,
          name: workspace.name,
          planLabel: planBadgeLabel(workspace),
          planName: planShortName[workspace.planTier],
          slug: workspace.slug,
        },
        backToWorkspaceHref: overviewHref,
        children: [
          shouldShowAnalyticsConsentBanner(model) &&
            AnalyticsConsentBanner(h, {
              onAccept: AppMessage.ChoseAnalyticsConsent({ choice: "granted" }),
              onDecline: AppMessage.ChoseAnalyticsConsent({ choice: "declined" }),
              showCookiePolicyLink: model.serverBillingEnabled === true,
            }),
          h.div.class("space-y-6").children(
            isOnboardingBannerVisible(model.route, workspace.sampleDataActive, model.isDemoMode) &&
              OnboardingBanner(h, {
                demoMode: model.isDemoMode,
                mcpCopied: model.copiedFieldId === "onboarding-mcp-snippet",
                mcpEndpointUrl: runtimeMcpUrl,
                mcpSnippetOpen: model.mcpSnippetOpen,
                onAddConnection: AppMessage.NavigatedToSettings({ page: "connections" }),
                onCopyMcpSnippet: AppMessage.CopiedValue({
                  fieldId: "onboarding-mcp-snippet",
                  label: "MCP config",
                  value: buildOnboardingMcpSnippet(runtimeMcpUrl),
                }),
                onDismissSampleBanner: AppMessage.DismissedSampleBanner(),
                ...(model.isDemoMode ? { onSignIn: AppMessage.NavigatedToLogin() } : {}),
                onToggleMcpSnippet: AppMessage.ToggledMcpSnippet(),
                workspaceName: workspace.name,
              }),
            renderMainWorkspaceRoute(h, ctx),
          ),
        ],
        expiringConnectionsCount: expiringConnections,
        headerActions: buildHeaderActions(h, model, workspace),
        mobileMenuOpen: model.mobileMenuOpen,
        navItems,
        onBackToWorkspace: AppMessage.NavigatedBackToWorkspace(),
        onChangeTheme: (theme) => AppMessage.ChangedTheme({ theme }),
        onClosePopovers: AppMessage.ClosedOverlays(),
        onCreateWorkspace: AppMessage.OpenedModal({ modal: "createWorkspace" }),
        onInviteMembers: AppMessage.OpenedModal({ modal: "inviteMember" }),
        onNavigate: (section) => AppMessage.NavigatedToSection({ section }),
        onNavigateSettings: (page) => AppMessage.NavigatedToSettings({ page }),
        onOpenCommandPalette: AppMessage.ToggledCommandPalette(),
        onOpenConnectionsHealth: AppMessage.NavigatedToSettings({ page: "connections" }),
        onSelectWorkspace: (workspaceId) => AppMessage.SelectedWorkspace({ workspaceId }),
        onSignOut: AppMessage.SignedOut(),
        onToggleMobileMenu: AppMessage.ToggledMobileMenu(),
        onToggleUserMenu: AppMessage.ToggledUserMenu(),
        onToggleWorkspaceMenu: AppMessage.ToggledWorkspaceMenu(),
        pageDescription: pageDescriptionOfRoute(model.route, workspace),
        pageTitle,
        settingsNavItems,
        sidebarMode,
        theme: model.theme,
        user: {
          avatarInitials: account.avatarInitials,
          email: account.email,
          mfaEnabled: account.mfaEnabled,
          name: account.name,
        },
        userMenuOpen: model.userMenuOpen,
        workspaceMenuOpen: model.workspaceMenuOpen,
        workspaces: model.snapshot.workspaces.map((ws) => ({
          id: ws.id,
          logoColor: ws.logoColor,
          logoInitials: ws.logoInitials,
          memberCount: ws.members.length,
          name: ws.name,
          planLabel: planBadgeLabel(ws),
          planName: planShortName[ws.planTier],
          slug: ws.slug,
        })),
      }),
      renderWorkspaceModals(h, ctx),
      PealCommandPalette(h, {
        items: buildAppCommandItems(model, workspace, isDark, expiringConnections),
        onChangeQuery: (query) => AppMessage.ChangedCommandQuery({ query }),
        onClose: AppMessage.ClosedOverlays(),
        open: model.commandPaletteOpen,
        query: model.commandQuery,
      }),
      PealToastStack(h, {
        onDismiss: (id) => AppMessage.DismissedToast({ id }),
        toasts: model.toasts,
      }),
    );
  },
});
