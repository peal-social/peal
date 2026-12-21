import { isXLinkPostBlocked } from "@peal/shared/Pricing";
import type {
  PealCommandItem,
  PealFilterBarMenu,
  PealNavItem,
  PealSettingsNavItem,
} from "@peal/ui/app";
import {
  AppShell,
  cx,
  PealButton,
  PealCard,
  PealCommandPalette,
  PealIcon,
  pealIcons,
  PealToastStack,
} from "@peal/ui/app";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Head, Router, Subscription } from "effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "effect/ui/html";
import {
  appUrl,
  hostDisplayForRuntime,
  isLiveBrowserSession,
  mcpEndpointForRuntime,
  setActiveBackendWorkspaceId,
} from "./api/PealBackendClient.ts";
import { LoadPublicConnectCommand, LoadPublicReviewCommand } from "./app/AppCommands.ts";
import {
  activeWorkspaceOf,
  allApiKeyScopes,
  AppNavigation,
  isDemoRoute,
  isSettingsRoute,
  navIdOfRoute,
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
import { publishHandlers } from "./app/handlers/publish.ts";
import {
  AppMessage,
  AppModel,
  extractPendingOAuthQueryFromWindow,
  isLiveMutating,
  keyboardSubscriptionFor,
  makeSessionHydrateCommand,
  mapPublicConnectPayload,
  mapPublicReviewPayload,
  readBrowserSearchParams,
  readInitialSystemDark,
} from "./app/handlers/shared.ts";
import { workspaceHandlers } from "./app/handlers/workspace.ts";
import { AdsView } from "./features/ads/AdsView.ts";
import { AnalyticsView, buildOrganicCsv } from "./features/analytics/AnalyticsView.ts";
import { AuthScreenView, InviteAcceptView, OAuthConsentView } from "./features/auth/AuthViews.ts";
import { makeDefaultComposerDraft } from "./features/composer/ComposerView.ts";
import { defaultMediaDisplayProps, MediaView } from "./features/media/MediaView.ts";
import { AppModals } from "./features/modals/AppModals.ts";
import {
  buildOnboardingMcpSnippet,
  OnboardingBanner,
} from "./features/onboarding/OnboardingBanner.ts";
import { OnboardingWelcomeView } from "./features/onboarding/OnboardingWelcomeView.ts";
import type { PublishViewMode } from "./features/publish/PublishView.ts";
import { defaultPublishDisplayProps, PublishView } from "./features/publish/PublishView.ts";
import { ClientConnectView } from "./features/review/ClientConnectView.ts";
import { ExternalReviewView } from "./features/review/ExternalReviewView.ts";
import {
  AccountAppearanceSettingsView,
  AccountGeneralSettingsView,
  AccountNotificationsSettingsView,
  AccountSecuritySettingsView,
} from "./features/settings/AccountSettingsViews.ts";
import {
  buildMcpSnippets,
  defaultDevLogsDisplayProps,
  DeveloperApiKeysSettingsView,
  DeveloperLogsSettingsView,
  DeveloperMcpSettingsView,
  DeveloperOAuthAppsSettingsView,
  DeveloperWebhooksSettingsView,
} from "./features/settings/DeveloperSettingsViews.ts";
import {
  defaultAuditDisplayProps,
  defaultConnectionsDisplayProps,
  defaultMembersDisplayProps,
  WorkspaceBillingSettingsView,
  WorkspaceConnectionsSettingsView,
  WorkspaceGeneralSettingsView,
  WorkspaceMembersSettingsView,
  WorkspaceSecuritySettingsView,
} from "./features/settings/WorkspaceSettingsViews.ts";
import {
  readDefaultWorkspaceSlug,
  readOnboardingRole,
  readThemePreference,
  syncDocumentThemeClass,
} from "./persistence/AppPersistence.ts";
import { AppRoute } from "./routes.ts";
import type { SamplePost, WorkspaceSnapshot } from "./state/WorkspaceData.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "./state/WorkspaceData.ts";
import { captureAppPageview } from "./telemetry/PostHogClient.ts";

export { AppMessage };

/**
 * Root Peal V2 Effect UI application component.
 * Flat `sidebar-07` shell, unified `Publish` view + sticky-footer Composer drawer,
 * live Better Auth + `/rpc` domain wiring on production routes, isolated `/demo` sandbox,
 * and floating toast feedback across both workspace and standalone routes.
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

    const pendingOAuthQuery = liveBrowser ? extractPendingOAuthQueryFromWindow() : "";

    // Check OAuth or Stripe return query params on live browser load for clear user feedback.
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
      if (connected !== null && connected.length > 0) {
        initialToasts.push({
          id: "toast_oauth_connected",
          title: `Connected ${connected} account`,
          tone: "success",
        });
      } else if (oauthError !== null && oauthError.length > 0) {
        initialToasts.push({
          description: oauthError,
          id: "toast_oauth_error",
          title: "OAuth connection did not complete",
          tone: "danger",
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
      analyticsCsvOpen: false,
      analyticsMetric: "impressions",
      analyticsOriginFilter: "all",
      apiKeyPreset: "all",
      apiKeyScopes: [...allApiKeyScopes],
      auditCategory: "all",
      auditDisplayProps: [...defaultAuditDisplayProps],
      auditSearch: "",
      auditSort: "newest",
      authEmail: "",
      authError: null,
      authName: "",
      authNotice: null,
      authPassword: "",
      authSamlDomain: demoMode ? activeWorkspace.samlSso.domain : "",
      authStatus: liveBrowser && !demoMode ? "checking" : "authenticated",
      authSubmitting: false,
      authTwoFactorCode: "",
      authTwoFactorRequired: false,
      authTwoFactorUseBackup: false,
      blueskyAppPassword: "",
      blueskyIdentifier: "",
      boostPostId: null,
      byoXClientIdDraft: activeWorkspace.byoXAppClientId ?? "",
      byoXClientSecretDraft: "",
      calendarPeriodOffset: 0,
      calendarRange: "week",
      chartRange: "14d",
      commandPaletteOpen: false,
      commandQuery: "",
      composerDraft:
        initialPost !== undefined
          ? postToDraft(initialPost)
          : makeDefaultComposerDraft(activeWorkspace.connections),
      composerPreviewPlatform: initialPost?.platforms[0] ?? null,
      composerSavedNotice: null,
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
      newWebhookEvents: ["post.published", "post.failed", "social_account.reconnect_required"],
      newWebhookUrl: "",
      newWorkspaceName: "",
      newWorkspaceSlug: "",
      nextSeq: 100,
      oauthProviders: null,
      onboardingRole,
      onboardingWorkspaceName: "",
      openFilterBarMenu: null,
      openRowMenuId: null,
      pendingMfaBackupCodes: [],
      pendingMfaTotpUri: "",
      pendingOAuthQuery,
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
      recoveryCodes: [],
      revealTokenLabel: "API key",
      revealTokenValue: "",
      reviewCommentDrafts: {},
      reviewerName: "",
      // IMPORTANT: NEVER mutate `route` away from `$.props.route` in `init` (avoids RouteMismatch warnings).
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
      snapshot: syncedSnapshot,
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
      xMonthlyCapDraft: String(Math.round(activeWorkspace.xMonthlyCapCents / 100)),
    };

    if (demoMode) {
      setActiveBackendWorkspaceId("");
    } else if (activeWorkspace.id.length > 0) {
      setActiveBackendWorkspaceId(activeWorkspace.id);
    }

    const startupCommands = [];

    // Hydrate runtime config + session on live non-demo entry routes (skip on zero-login public visitor routes).
    const isPublicVisitorRoute = initialRoute._tag === "Review" || initialRoute._tag === "Connect";
    if (liveBrowser && !demoMode && !isPublicVisitorRoute) {
      startupCommands.push(makeSessionHydrateCommand(initialModel.sessionEpoch));
    }

    if (liveBrowser && initialRoute._tag === "Review") {
      const token = initialRoute.params.token;
      startupCommands.push(
        LoadPublicReviewCommand.make({ token }).pipe(
          Command.map((res) =>
            res.ok
              ? AppMessage.PublicReviewLoaded(mapPublicReviewPayload(token, res.data))
              : AppMessage.PublicReviewLoaded({
                  error: res.error,
                  ok: false,
                  posts: [],
                  reviewBatchId: "",
                  title: "Post Review",
                  token,
                }),
          ),
        ),
      );
    }

    if (liveBrowser && initialRoute._tag === "Connect") {
      const token = initialRoute.params.token;
      startupCommands.push(
        LoadPublicConnectCommand.make({ token }).pipe(
          Command.map(({ link, oauthProviders }) =>
            link.ok
              ? AppMessage.PublicConnectLoaded(
                  mapPublicConnectPayload(token, link.data, oauthProviders),
                )
              : AppMessage.PublicConnectLoaded({
                  allowedAdNetworks: [],
                  allowedPlatforms: [],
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

    if (initialRoute._tag === "WorkspaceIndex") {
      startupCommands.push(
        AppNavigation.Publish.replace({
          params: { workspace: initialRoute.params.workspace },
        }).pipe(Command.asNoop),
      );
    } else if (!liveBrowser && initialRoute._tag === "Index") {
      startupCommands.push(
        (onboardingRole === null
          ? AppNavigation.OnboardingWelcome.replace()
          : AppNavigation.Publish.replace({
              params: { workspace: defaultSlug || "northstar" },
            })
        ).pipe(Command.asNoop),
      );
    }

    return startupCommands.length > 0
      ? $.set(initialModel).run(...startupCommands)
      : $.set(initialModel);
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", (dark) =>
      AppMessage.ChangedSystemTheme({ dark }),
    ),
    model.toasts[0] !== undefined &&
      isLiveBrowserSession() &&
      Subscription.make("toastAutoDismiss", model.toasts[0].id, (toastId) =>
        Stream.fromEffect(
          Effect.sleep("4.5 seconds").pipe(Effect.as(AppMessage.DismissedToast({ id: toastId }))),
        ),
      ),
    keyboardSubscriptionFor(model),
  ],
  update: {
    ...adsHandlers,
    ...authHandlers,
    ...chromeHandlers,
    ...connectionsHandlers,
    ...enterpriseHandlers,
    ...mediaHandlers,
    ...publishHandlers,
    ...workspaceHandlers,
  },
  view: (h, model) => {
    const workspace = activeWorkspaceOf(model.snapshot);
    const { account } = model.snapshot;
    const isDark = model.theme === "dark" || (model.theme === "system" && model.systemDark);
    const runtimeMcpUrl = mcpEndpointForRuntime();
    const runtimeHostPrefix = `${hostDisplayForRuntime()}/`;

    const toastStack = PealToastStack(h, {
      onDismiss: (id) => AppMessage.DismissedToast({ id }),
      toasts: model.toasts,
    });

    // Better Auth Enterprise Login & Signup screens (`/login`, `/signup`)
    if (model.route._tag === "Login" || model.route._tag === "Signup") {
      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        AuthScreenView(h, {
          authEmail: model.authEmail,
          authError: model.authError,
          authName: model.authName,
          authNotice: model.authNotice,
          authPassword: model.authPassword,
          authSamlDomain: model.authSamlDomain,
          authSubmitting: model.authSubmitting,
          githubEnabled: model.githubAuthEnabled,
          googleEnabled: model.googleAuthEnabled,
          mode: model.route._tag === "Signup" ? "signup" : "login",
          onCancelTwoFactor: AppMessage.CancelledTwoFactor(),
          onChangeEmail: (value) => AppMessage.ChangedAuthEmail({ value }),
          onChangeName: (value) => AppMessage.ChangedAuthName({ value }),
          onChangePassword: (value) => AppMessage.ChangedAuthPassword({ value }),
          onChangeSamlDomain: (value) => AppMessage.ChangedAuthSamlDomain({ value }),
          onChangeTwoFactorCode: (value) => AppMessage.ChangedAuthTwoFactorCode({ value }),
          onContinueDemo: AppMessage.EnteredDemoMode(),
          onNavigateMode: (mode) => AppMessage.NavigatedAuthMode({ mode }),
          onStartSocialAuth: (provider) => AppMessage.StartedSocialAuth({ provider }),
          onSubmitEmailAuth: AppMessage.SubmittedEmailAuth(),
          onSubmitSamlSso: AppMessage.SubmittedSamlSso(),
          onSubmitTwoFactor: AppMessage.SubmittedTwoFactor(),
          onToggleTwoFactorBackup: AppMessage.ToggledTwoFactorBackupMode(),
          twoFactorCode: model.authTwoFactorCode,
          twoFactorRequired: model.authTwoFactorRequired,
          twoFactorUseBackup: model.authTwoFactorUseBackup,
        }),
        toastStack,
      );
    }

    // Better Auth OAuth 2.1 Authorization Consent Screen (`/oauth/consent`)
    if (model.route._tag === "OAuthConsent") {
      const rawScopes = model.route.search.scope ?? "openid workspace:read workspace:publish";
      const scopes = rawScopes.split(/\s+/u).filter((s) => s.length > 0);

      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        OAuthConsentView(h, {
          clientId: model.route.search.client_id ?? "peal-mcp-client",
          consentCode: model.route.search.consent_code ?? "",
          error: model.authError,
          onApprove: AppMessage.SubmittedOAuthConsent({ accept: true }),
          onDeny: AppMessage.SubmittedOAuthConsent({ accept: false }),
          scopes,
          submitting: model.authSubmitting,
          workspaceName: workspace.name || "your Peal workspace",
        }),
        toastStack,
      );
    }

    // Standalone workspace invitation acceptance (`/invite/:slug`)
    if (model.route._tag === "Invite") {
      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        InviteAcceptView(h, {
          authenticated: model.authStatus === "authenticated" && account.email.length > 0,
          error: model.authError,
          invitationSlug: model.route.params.slug,
          onAccept: AppMessage.AcceptedInvitation(),
          onGoToLogin: AppMessage.NavigatedToLogin(),
          submitting: model.authSubmitting,
          userEmail: account.email,
          workspaceLabel: model.route.search.workspace ?? model.route.params.slug,
        }),
        toastStack,
      );
    }

    // Full-screen Onboarding Welcome screen
    if (model.route._tag === "OnboardingWelcome") {
      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        OnboardingWelcomeView(h, {
          email: account.email,
          helpOpen: model.welcomeHelpOpen,
          ...(isLiveMutating(model) && model.snapshot.workspaces.length === 0
            ? {
                onChangeWorkspaceName: (name: string) =>
                  AppMessage.ChangedOnboardingWorkspaceName({ name }),
                workspaceName: model.onboardingWorkspaceName,
              }
            : {}),
          onSelectAgency: AppMessage.SelectedOnboardingRole({ role: "agency" }),
          onSelectCreator: AppMessage.SelectedOnboardingRole({ role: "creator" }),
          onSwitchAccount: AppMessage.SwitchedWelcomeAccount(),
          onToggleHelp: AppMessage.ToggledWelcomeHelp(),
          selectedPlan: model.route.search.plan ?? null,
          submitting: model.modalSubmitting,
          switchAccountNotice: model.welcomeSwitchNotice,
        }),
        toastStack,
      );
    }

    // Standalone zero-login client review batch
    if (model.route._tag === "Review") {
      const publicRev = model.publicReview;
      const reviewPosts: readonly SamplePost[] =
        publicRev !== null
          ? publicRev.posts.map((post, idx) => ({
              dayOfWeek: "Mon",
              draftPreservedOnFailure: false,
              failureReason: null,
              firstComment: "",
              id: post.id,
              instagramFormat: "feed",
              linkedAdCampaignId: null,
              liveVerified: false,
              liveVerifiedNote: null,
              mediaIds: [],
              platforms: [...post.platforms],
              scheduledAtLabel: post.scheduledAtLabel,
              sortOrder: idx + 1,
              status: "inReview",
              text: post.text,
              threadFollowUp: "",
              tiktokMode: "directPost",
              title: post.title,
              xOverrideText: "",
            }))
          : workspace.posts;

      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        ExternalReviewView(h, {
          commentDrafts: model.reviewCommentDrafts,
          decisions: publicRev !== null ? publicRev.decisions : workspace.reviewDecisions,
          ...(publicRev !== null ? { error: publicRev.error, loading: publicRev.loading } : {}),
          onChangeComment: (postId, comment) =>
            AppMessage.ChangedReviewComment({ comment, postId }),
          onChangeReviewerName: (name) => AppMessage.ChangedReviewerName({ name }),
          onRecordDecision: (postId, decision) =>
            AppMessage.RecordedReviewDecision({ decision, postId }),
          posts: reviewPosts,
          reviewerName: model.reviewerName,
          token: model.route.params.token,
          workspaceName: publicRev !== null ? publicRev.title : workspace.name,
        }),
        toastStack,
      );
    }

    // Standalone zero-login client OAuth connect link
    if (model.route._tag === "Connect") {
      const publicConn = model.publicConnect;

      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        ClientConnectView(h, {
          ...(publicConn !== null
            ? {
                allowedAdNetworks: publicConn.allowedAdNetworks,
                allowedPlatforms: publicConn.allowedPlatforms,
                connectedAdNetworks: publicConn.connectedAdNetworks,
                error: publicConn.error,
                loading: publicConn.loading,
              }
            : {}),
          connectedPlatforms:
            publicConn !== null
              ? publicConn.connectedPlatforms
              : workspace.connections.map((connection) => connection.platform),
          oauthProviders: model.oauthProviders,
          onConnectAdNetwork: (network) => AppMessage.ConnectedClientAdNetwork({ network }),
          onConnectPlatform: (platform, loginKind) =>
            AppMessage.ConnectedClientPlatform({
              ...(loginKind !== undefined ? { loginKind } : {}),
              platform,
            }),
          token: model.route.params.token,
          workspaceName: publicConn !== null ? publicConn.label : workspace.name,
        }),
        toastStack,
      );
    }

    // Production auth-check loading screen — NEVER flashes Northstar Robotics demo data on live routes!
    if (isLiveBrowserSession() && !model.isDemoMode && model.authStatus === "checking") {
      return h.div
        .class(
          cx(
            "min-h-screen flex items-center justify-center bg-background text-foreground",
            isDark && "dark",
          ),
        )
        .children(
          h.div
            .class("space-y-2 text-center")
            .children(
              h.p
                .class("text-sm font-medium text-foreground")
                .children("Loading your Peal workspace…"),
              h.p
                .class("text-xs text-muted-foreground")
                .children("Verifying session and configuration."),
            ),
          toastStack,
        );
    }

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
    const reviewCount = workspace.posts.filter((post) => post.status === "inReview").length;
    const showShareReviewAction =
      reviewCount > 0 || workspace.planTier === "agency" || model.onboardingRole === "agency";

    const navItems: readonly PealNavItem[] = [
      {
        badge: String(workspace.posts.length),
        href: AppRoute.Publish.href({ params: { workspace: workspace.slug } }),
        id: "publish",
        label: "Publish",
      },
      {
        badge: String(workspace.mediaAssets.length),
        href: AppRoute.Media.href({ params: { workspace: workspace.slug } }),
        id: "media",
        label: "Media",
      },
      {
        href: AppRoute.Analytics.href({ params: { workspace: workspace.slug } }),
        id: "analytics",
        label: "Analytics",
      },
      {
        ...(pendingChanges > 0 ? { badge: String(pendingChanges) } : {}),
        href: AppRoute.Ads.href({ params: { workspace: workspace.slug } }),
        id: "ads",
        label: "Ads",
      },
      {
        href: AppRoute.SettingsGeneral.href({ params: { workspace: workspace.slug } }),
        id: "settings",
        label: "Settings",
      },
    ];

    const settingsNavItems: readonly PealSettingsNavItem[] = [
      {
        group: "Workspace",
        href: AppRoute.SettingsGeneral.href({ params: { workspace: workspace.slug } }),
        id: "general",
        label: "General",
      },
      {
        ...(expiringConnections > 0 ? { badge: String(expiringConnections) } : {}),
        group: "Workspace",
        href: AppRoute.SettingsConnections.href({ params: { workspace: workspace.slug } }),
        id: "connections",
        label: "Connections",
      },
      {
        group: "Workspace",
        href: AppRoute.SettingsMembers.href({ params: { workspace: workspace.slug } }),
        id: "members",
        label: "Members",
      },
      {
        group: "Workspace",
        href: AppRoute.SettingsBilling.href({ params: { workspace: workspace.slug } }),
        id: "billing",
        label: "Billing",
      },
      {
        group: "Workspace",
        href: AppRoute.SettingsSecurity.href({ params: { workspace: workspace.slug } }),
        id: "security",
        label: "Security",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsApiKeys.href({ params: { workspace: workspace.slug } }),
        id: "apiKeys",
        label: "API Keys",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsOAuthApps.href({ params: { workspace: workspace.slug } }),
        id: "oauthApps",
        label: "OAuth",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsMcp.href({ params: { workspace: workspace.slug } }),
        id: "mcp",
        label: "MCP",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsWebhooks.href({ params: { workspace: workspace.slug } }),
        id: "webhooks",
        label: "Webhooks",
      },
      {
        group: "Developers",
        href: AppRoute.SettingsLogs.href({ params: { workspace: workspace.slug } }),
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
      {
        group: "Account",
        href: AppRoute.AccountSettingsNotifications.href(),
        id: "accountNotifications",
        label: "Notifications",
      },
    ];

    const isPublishRoute =
      model.route._tag === "Publish" ||
      model.route._tag === "PublishNew" ||
      model.route._tag === "PublishPost" ||
      model.route._tag === "Index" ||
      model.route._tag === "Demo" ||
      model.route._tag === "WorkspaceIndex";
    const composerOpen = model.route._tag === "PublishNew" || model.route._tag === "PublishPost";

    const otherWorkspaces = model.snapshot.workspaces.filter((ws) => ws.id !== workspace.id);
    const commandItems: readonly PealCommandItem<AppMessage>[] = model.commandPaletteOpen
      ? [
          {
            group: "Navigation",
            id: "nav-publish",
            keywords: "posts calendar schedule queue compose",
            label: "Publish",
            onSelect: AppMessage.NavigatedToSection({ section: "publish" }),
            shortcut: "G P",
          },
          {
            group: "Navigation",
            id: "nav-new-post",
            keywords: "compose write draft schedule",
            label: "New post",
            onSelect: AppMessage.OpenedNewPost(),
            shortcut: "C",
          },
          {
            group: "Navigation",
            id: "nav-media",
            keywords: "images video assets library",
            label: "Media",
            onSelect: AppMessage.NavigatedToSection({ section: "media" }),
            shortcut: "G M",
          },
          {
            group: "Navigation",
            id: "nav-analytics",
            keywords: "impressions csv metrics organic insights",
            label: "Analytics",
            onSelect: AppMessage.NavigatedToSection({ section: "analytics" }),
            shortcut: "G A",
          },
          {
            group: "Navigation",
            id: "nav-ads",
            keywords: "meta google change sheets boost campaigns",
            label: "Ads",
            onSelect: AppMessage.NavigatedToSection({ section: "ads" }),
            shortcut: "G D",
          },
          {
            group: "Navigation",
            id: "nav-settings",
            keywords: "workspace members billing webhooks api mcp security",
            label: "Settings",
            onSelect: AppMessage.NavigatedToSection({ section: "settings" }),
            shortcut: "G S",
          },
          {
            group: "Settings",
            id: "set-connections",
            keywords: "oauth accounts token reconnect",
            label: "Manage Connections",
            meta:
              expiringConnections > 0
                ? `${String(expiringConnections)} expiring`
                : `${String(workspace.connections.length)} connected`,
            onSelect: AppMessage.NavigatedToSettings({ page: "connections" }),
          },
          {
            group: "Settings",
            id: "set-members",
            keywords: "team users roles invites owner editor approver",
            label: "Members & Roles",
            onSelect: AppMessage.NavigatedToSettings({ page: "members" }),
          },
          {
            group: "Settings",
            id: "set-billing",
            keywords: "billing plans pricing stripe subscription x guardrail cap",
            label: "Billing & Plans",
            onSelect: AppMessage.NavigatedToSettings({ page: "billing" }),
          },
          {
            group: "Settings",
            id: "set-security",
            keywords: "security saml sso scim audit log enterprise",
            label: "Security (SAML, SCIM & Audit)",
            onSelect: AppMessage.NavigatedToSettings({ page: "security" }),
          },
          {
            group: "Settings",
            id: "set-api-keys",
            keywords: "api keys tokens bearer cli sdk",
            label: "API Keys",
            onSelect: AppMessage.NavigatedToSettings({ page: "apiKeys" }),
          },
          {
            group: "Settings",
            id: "set-oauth-apps",
            keywords: "oauth 2.1 apps clients dcr",
            label: "OAuth 2.1 Apps",
            onSelect: AppMessage.NavigatedToSettings({ page: "oauthApps" }),
          },
          {
            group: "Settings",
            id: "set-mcp",
            keywords: "claude cursor codex remote mcp server",
            label: "Configure MCP Server",
            onSelect: AppMessage.NavigatedToSettings({ page: "mcp" }),
          },
          {
            group: "Settings",
            id: "set-webhooks",
            keywords: "webhooks standard hmac signing endpoints",
            label: "Webhooks",
            onSelect: AppMessage.NavigatedToSettings({ page: "webhooks" }),
          },
          {
            group: "Settings",
            id: "set-logs",
            keywords: "developer logs api webhook delivery history",
            label: "Developer Logs",
            onSelect: AppMessage.NavigatedToSettings({ page: "logs" }),
          },
          {
            group: "Settings",
            id: "set-appearance",
            keywords: "dark light system theme appearance",
            label: "Appearance & Theme",
            onSelect: AppMessage.NavigatedToSettings({ page: "accountAppearance" }),
          },
          {
            group: "Actions",
            id: "act-review",
            keywords: "client approval share link",
            label: "Share review link",
            onSelect: AppMessage.OpenedReviewBatchPreview(),
          },
          {
            group: "Actions",
            id: "act-connect-link",
            keywords: "client oauth onboarding link",
            label: "Client connect link",
            onSelect: AppMessage.OpenedModal({ modal: "clientConnectLink" }),
          },
          {
            group: "Actions",
            id: "act-theme-toggle",
            keywords: "dark light mode appearance theme",
            label: isDark ? "Switch to light mode" : "Switch to dark mode",
            ...(model.theme === "system" ? { meta: "System" } : {}),
            onSelect: AppMessage.ToggledTheme(),
          },
          ...otherWorkspaces.map((ws): PealCommandItem<AppMessage> => ({
            group: "Workspaces",
            id: `ws-${ws.id}`,
            keywords: "switch workspace",
            label: `Switch to ${ws.name}`,
            meta: planBadgeLabel(ws),
            onSelect: AppMessage.SelectedWorkspace({ workspaceId: ws.id }),
          })),
          ...workspace.posts.map((post): PealCommandItem<AppMessage> => ({
            group: "Posts",
            id: `post-${post.id}`,
            keywords: `${post.status} ${post.platforms.join(" ")}`,
            label: post.title,
            meta: post.scheduledAtLabel,
            onSelect: AppMessage.OpenedPostInComposer({ postId: post.id }),
          })),
        ]
      : [];

    const renderPublishContent = () =>
      PublishView(h, {
        activeFilterCategory: model.activeFilterCategory,
        calendarPeriodOffset: model.calendarPeriodOffset,
        calendarRange: model.calendarRange,
        composer: {
          connections: workspace.connections,
          draft: model.composerDraft,
          mediaAssets: workspace.mediaAssets,
          onChangeDay: (day) => AppMessage.ChangedComposerDay({ day }),
          onChangeFirstComment: (value) => AppMessage.ChangedComposerFirstComment({ value }),
          onChangeInstagramFormat: (format) =>
            AppMessage.ChangedComposerInstagramFormat({ format }),
          onChangeScheduledAt: (value) => AppMessage.ChangedComposerScheduledAt({ value }),
          onChangeText: (value) => AppMessage.ChangedComposerText({ value }),
          onChangeThreadFollowUp: (value) => AppMessage.ChangedComposerThreadFollowUp({ value }),
          onChangeTiktokMode: (mode) => AppMessage.ChangedComposerTiktokMode({ mode }),
          onChangeTitle: (value) => AppMessage.ChangedComposerTitle({ value }),
          onChangeXOverride: (value) => AppMessage.ChangedComposerXOverride({ value }),
          onMoveXLinkToReply: AppMessage.MovedXLinkToSelfReply(),
          onRemoveXLinksForCloud: AppMessage.RemovedXLinksForCloud(),
          onSaveDraft: AppMessage.SavedComposerPost({ status: "draft" }),
          onSchedulePost: AppMessage.SavedComposerPost({ status: "scheduled" }),
          onSelectPreviewPlatform: (platform) => AppMessage.ChangedPreviewPlatform({ platform }),
          onSubmitForReview: AppMessage.SavedComposerPost({ status: "inReview" }),
          onToggleMedia: (mediaId) => AppMessage.ToggledComposerMedia({ mediaId }),
          onTogglePlatform: (platform) => AppMessage.ToggledComposerPlatform({ platform }),
          onToggleXLinkCapConfirmed: (confirmed) =>
            AppMessage.ToggledComposerXLinkCap({ confirmed }),
          previewPlatform: model.composerPreviewPlatform,
          savedNotice: model.composerSavedNotice,
          xLinkPostsBlockedOnCloud: isXLinkPostBlocked({
            billingEnabled: model.serverBillingEnabled ?? workspace.planTier !== "selfHosted",
            tier: workspace.planTier,
            xBillingMode: workspace.xBillingMode,
          }),
        },
        composerOpen,
        density: model.publishDensity,
        displayProps: model.publishDisplayProps,
        filterQuery: model.filterPopoverQuery,
        onBackFilterCategory: AppMessage.BackedFilterCategory(),
        onBoostPost: (postId) => AppMessage.OpenedBoostForPost({ postId }),
        onCalendarStep: (delta) => AppMessage.SteppedCalendarPeriod({ delta }),
        onChangeDensity: (density) => AppMessage.ChangedPublishDensity({ density }),
        onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
        onChangePlatformFilter: (filter) => AppMessage.ChangedPublishPlatformFilter({ filter }),
        onChangeSearchQuery: (query) => AppMessage.ChangedPublishSearchQuery({ query }),
        onChangeSort: (sort) => AppMessage.ChangedPublishSort({ sort }),
        onChangeStatusFilter: (filter) => AppMessage.ChangedPublishStatusFilter({ filter }),
        onClearFilters: AppMessage.ClearedPublishFilters(),
        onCloseComposer: AppMessage.ClosedComposer(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCreateForDay: (day) => AppMessage.OpenedNewPostForDay({ day }),
        onCreatePost: AppMessage.OpenedNewPost(),
        onDeletePost: (postId) => AppMessage.DeletedPost({ postId }),
        onDuplicatePost: (postId) => AppMessage.DuplicatedPost({ postId }),
        onOpenFilterCategory: (categoryId) => AppMessage.OpenedFilterCategory({ categoryId }),
        onOpenPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
        onResetDisplay: AppMessage.ResetPublishDisplay(),
        onRetryFailedPost: (postId) => AppMessage.RetriedFailedPost({ postId }),
        onSelectCalendarRange: (range) => AppMessage.ChangedCalendarRange({ range }),
        onSelectViewMode: (view) => AppMessage.ChangedPublishViewMode({ view }),
        onToggleDisplayProp: (propId) => AppMessage.ToggledPublishDisplayProp({ propId }),
        onToggleFilterBarMenu: (menu: PealFilterBarMenu) =>
          AppMessage.ToggledFilterBarMenu({ menu }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        onToggleShowPublished: (show) => AppMessage.ToggledPublishShowPublished({ show }),
        openFilterBarMenu: model.openFilterBarMenu,
        openRowMenuId: model.openRowMenuId,
        platformFilter: model.publishPlatformFilter,
        posts: workspace.posts,
        searchQuery: model.publishSearchQuery,
        showPublished: model.publishShowPublished,
        sort: model.publishSort,
        statusFilter: model.publishStatusFilter,
        timezone: workspace.timezone,
        useCurrentDate: isLiveMutating(model),
        viewMode: model.publishViewMode,
      });

    // Contextual top-right header actions per page (opens clean centered modals)
    const headerActions = [
      isPublishRoute &&
        showShareReviewAction &&
        PealButton(h, {
          children: ["Share review link"],
          key: "hdr-review-link",
          onPress: AppMessage.OpenedReviewBatchPreview(),
          size: "sm",
          variant: "secondary",
        }),
      isPublishRoute &&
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
      (model.route._tag === "Analytics" || model.route._tag === "Ads") &&
        PealButton(h, {
          children: ["New post"],
          key: "hdr-quick-post",
          onPress: AppMessage.OpenedNewPost(),
          shortcut: "C",
          size: "sm",
          variant: "primary",
        }),
      model.route._tag === "SettingsConnections" &&
        h.button
          .key("hdr-connect-link-icon")
          .attrs({
            "aria-label": "Client connect link",
            title: "Share zero-login Client Connect Link",
            type: "button",
          })
          .class(
            "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground shadow-2xs transition-colors hover:border-zinc-300 hover:bg-sidebar hover:text-foreground dark:hover:border-zinc-700 cursor-pointer",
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

    const resolvedAccountId =
      account.id !== undefined && account.id.length > 0 ? account.id : "user_demo";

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
        backToWorkspaceHref: AppRoute.Publish.href({ params: { workspace: workspace.slug } }),
        children: [
          h.div.class("space-y-5").children(
            isPublishRoute &&
              (workspace.sampleDataActive || model.isDemoMode) &&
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
            AppRoute.match(model.route, {
              AccountSettings: () =>
                AccountGeneralSettingsView(h, {
                  account,
                  accountDeleted: model.accountDeleted,
                  avatarDraft: model.acctAvatarDraft,
                  avatarMenuOpen: model.identityMediaMenuOpen,
                  copiedFieldId: model.copiedFieldId,
                  defaultWorkspaceDraft: model.acctDefaultWorkspaceDraft,
                  emailDraft: model.acctEmailDraft,
                  nameDraft: model.acctNameDraft,
                  onChangeAvatarDraft: (initials) =>
                    AppMessage.ChangedAccountAvatarDraft({ initials }),
                  onChangeDefaultWorkspaceDraft: (slug) =>
                    AppMessage.ChangedAccountDefaultWorkspaceDraft({ slug }),
                  onChangeEmailDraft: (email) => AppMessage.ChangedAccountEmailDraft({ email }),
                  onChangeNameDraft: (name) => AppMessage.ChangedAccountNameDraft({ name }),
                  onCloseAvatarMenu: AppMessage.ClosedOverlays(),
                  onCopyUserId: AppMessage.CopiedValue({
                    fieldId: "acct-user-id",
                    label: "User ID",
                    value: resolvedAccountId,
                  }),
                  onOpenDeleteAccountModal: AppMessage.OpenedModal({ modal: "deleteAccount" }),
                  onSaveAccountDefaultWorkspace: AppMessage.SavedAccountDefaultWorkspace(),
                  onSaveAccountIdentity: AppMessage.SavedAccountIdentity(),
                  onSelectAvatarFile: (filename) =>
                    AppMessage.SelectedIdentityMediaFile({ filename, scope: "account" }),
                  onToggleAvatarMenu: AppMessage.ToggledIdentityMediaMenu(),
                  workspaces: model.snapshot.workspaces,
                }),
              AccountSettingsAppearance: () =>
                AccountAppearanceSettingsView(h, {
                  onChangeTheme: (theme) => AppMessage.ChangedTheme({ theme }),
                  systemDark: model.systemDark,
                  theme: model.theme,
                }),
              AccountSettingsNotifications: () =>
                AccountNotificationsSettingsView(h, {
                  notifications: account.notifications,
                  onToggleNotification: (key, enabled) =>
                    AppMessage.ToggledAccountNotification({ enabled, key }),
                }),
              AccountSettingsSecurity: () =>
                AccountSecuritySettingsView(h, {
                  account,
                  githubEnabled: model.githubAuthEnabled,
                  googleEnabled: model.googleAuthEnabled,
                  isLiveMode: isLiveMutating(model),
                  ...(isLiveMutating(model)
                    ? {
                        mfaPasswordDraft: model.acctMfaPasswordDraft,
                        onChangeMfaPasswordDraft: (value: string) =>
                          AppMessage.ChangedAccountMfaPasswordDraft({ value }),
                      }
                    : {}),
                  onRegenerateRecoveryCodes: AppMessage.RegeneratedRecoveryCodes(),
                  onRevokeAllOtherSessions: AppMessage.RevokedAllOtherSessions(),
                  onRevokeSession: (sessionId) => AppMessage.RevokedSession({ sessionId }),
                  onToggleMfa: (enabled) => AppMessage.ToggledAccountMfa({ enabled }),
                  onToggleOAuthProvider: (provider) =>
                    AppMessage.ToggledAccountOAuthProvider({ provider }),
                }),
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
                  onDisconnectAdAccount: (accountId) =>
                    AppMessage.DisconnectedAdAccount({ accountId }),
                  onDismissBoostPrompt: AppMessage.DismissedBoostPrompt(),
                  onHoverChartPoint: (index) => AppMessage.HoveredChartPoint({ index }),
                  onRejectProposal: (proposalId) => AppMessage.RejectedAdProposal({ proposalId }),
                  onRollbackProposal: (proposalId) =>
                    AppMessage.RolledBackAdProposal({ proposalId }),
                  onSaveAccountCaps: (accountId) => AppMessage.SavedAdAccountCaps({ accountId }),
                  onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
                  onSelectMetric: (metric) => AppMessage.ChangedAdsMetric({ metric }),
                  onSelectTab: (tab) => AppMessage.ChangedAdsTab({ tab }),
                  onToggleAccountWrites: (accountId, enableWrites) =>
                    AppMessage.ToggledAdAccountWrites({ accountId, enableWrites }),
                  proposals: workspace.changeProposals,
                }),
              Analytics: () => {
                const filteredOrganicMetrics =
                  model.analyticsOriginFilter === "all"
                    ? workspace.organicMetrics
                    : workspace.organicMetrics.filter(
                        (row) => row.origin === model.analyticsOriginFilter,
                      );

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
                  onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
                  onSelectMetric: (metric) => AppMessage.ChangedAnalyticsMetric({ metric }),
                  onSelectOriginFilter: (filter) =>
                    AppMessage.ChangedAnalyticsOriginFilter({ filter }),
                  onToggleCsvPreview: AppMessage.ToggledAnalyticsCsvPreview(),
                  originFilter: model.analyticsOriginFilter,
                });
              },
              Connect: () => null,
              Demo: () => renderPublishContent(),
              Index: () => renderPublishContent(),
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
                  onAttachToComposer: (assetId) => AppMessage.AttachedMediaToComposer({ assetId }),
                  onBackFilterCategory: AppMessage.BackedFilterCategory(),
                  onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
                  onChangeLayout: (layout) => AppMessage.ChangedMediaLayout({ layout }),
                  onChangeSearch: (query) => AppMessage.ChangedMediaSearch({ query }),
                  onChangeSort: (sort) => AppMessage.ChangedMediaSort({ sort }),
                  onClearFilters: AppMessage.ClearedMediaFilters(),
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onDeleteAsset: (assetId) => AppMessage.DeletedMediaAsset({ assetId }),
                  onOpenFilterCategory: (categoryId) =>
                    AppMessage.OpenedFilterCategory({ categoryId }),
                  onOpenUploadModal: AppMessage.OpenedModal({ modal: "uploadMedia" }),
                  onResetDisplay: AppMessage.ResetMediaDisplay(),
                  onSelectFilter: (filter) => AppMessage.ChangedMediaFilter({ filter }),
                  onToggleDisplayProp: (propId) => AppMessage.ToggledMediaDisplayProp({ propId }),
                  onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
                  onUpdateAltText: (assetId, altText) =>
                    AppMessage.UpdatedMediaAltText({ altText, assetId }),
                  openFilterBarMenu: model.openFilterBarMenu,
                  searchQuery: model.mediaSearch,
                  sort: model.mediaSort,
                }),
              NotFound: () =>
                PealCard(h, {
                  action: [
                    PealButton(h, {
                      children: ["Return to Publish"],
                      onPress: AppMessage.NavigatedToSection({ section: "publish" }),
                      size: "sm",
                      variant: "primary",
                    }),
                  ],
                  children: [
                    h.p
                      .class("text-sm text-muted-foreground")
                      .children("Check the URL or use the sidebar to return to your workspace."),
                  ],
                  title: "Route not found",
                }),
              OAuthConsent: () => null,
              OnboardingWelcome: () => null,
              Publish: () => renderPublishContent(),
              PublishNew: () => renderPublishContent(),
              PublishPost: () => renderPublishContent(),
              Review: () => null,
              SettingsApiKeys: () =>
                DeveloperApiKeysSettingsView(h, {
                  copiedFieldId: model.copiedFieldId,
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onCopyKeyPrefix: (keyId, prefix) =>
                    AppMessage.CopiedValue({
                      fieldId: `apikey-${keyId}`,
                      label: "API key prefix",
                      value: prefix,
                    }),
                  onOpenCreateApiKeyModal: AppMessage.OpenedModal({ modal: "createApiKey" }),
                  onRevokeApiKey: (keyId) => AppMessage.RevokedApiKey({ keyId }),
                  onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
                  openRowMenuId: model.openRowMenuId,
                  workspace,
                }),
              SettingsBilling: () =>
                WorkspaceBillingSettingsView(h, {
                  byoXClientIdDraft: model.byoXClientIdDraft,
                  byoXClientSecretDraft: model.byoXClientSecretDraft,
                  onChangeByoXClientId: (value) => AppMessage.ChangedByoXClientId({ value }),
                  onChangeByoXClientSecret: (value) =>
                    AppMessage.ChangedByoXClientSecret({ value }),
                  onChangePlanTier: (tier) => AppMessage.ChangedPlanTier({ tier }),
                  onChangeXBillingMode: (mode) => AppMessage.ChangedXBillingMode({ mode }),
                  onChangeXMonthlyCapDollars: (dollars) =>
                    AppMessage.ChangedXMonthlyCapDollars({ dollars }),
                  onCommitXMonthlyCap: AppMessage.CommittedXMonthlyCap(),
                  onOpenBillingPortal: AppMessage.OpenedBillingPortal(),
                  onOpenCancelPlanModal: AppMessage.OpenedModal({ modal: "cancelPlan" }),
                  onRemoveByoXApp: AppMessage.RemovedByoXApp(),
                  onRemovePaymentMethod: AppMessage.RemovedPaymentMethod(),
                  onSaveByoXApp: AppMessage.SavedByoXApp(),
                  serverBillingEnabled: model.serverBillingEnabled,
                  workspace,
                  xMonthlyCapDraft: model.xMonthlyCapDraft,
                }),
              SettingsConnections: () =>
                WorkspaceConnectionsSettingsView(h, {
                  activeFilterCategory: model.activeFilterCategory,
                  displayProps: model.connectionsDisplayProps,
                  filterQuery: model.filterPopoverQuery,
                  healthFilter: model.connectionsHealthFilter,
                  onBackFilterCategory: AppMessage.BackedFilterCategory(),
                  onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
                  onChangeHealthFilter: (filter) =>
                    AppMessage.ChangedConnectionsHealthFilter({ filter }),
                  onChangePlatformFilter: (filter) =>
                    AppMessage.ChangedConnectionsPlatformFilter({ filter }),
                  onChangeSearch: (query) => AppMessage.ChangedConnectionsSearch({ query }),
                  onChangeSort: (sort) => AppMessage.ChangedConnectionsSort({ sort }),
                  onClearFilters: AppMessage.ClearedConnectionsFilters(),
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onCopyHandle: (handle) =>
                    AppMessage.CopiedValue({
                      fieldId: `handle-${handle}`,
                      label: "Handle",
                      value: handle,
                    }),
                  onDisconnectConnection: (connectionId) =>
                    AppMessage.DisconnectedConnection({ connectionId }),
                  onOpenAddConnectionModal: AppMessage.OpenedModal({ modal: "addConnection" }),
                  onOpenFilterCategory: (categoryId) =>
                    AppMessage.OpenedFilterCategory({ categoryId }),
                  onReconnectConnection: (connectionId) =>
                    AppMessage.ReconnectedConnection({ connectionId }),
                  onResetDisplay: AppMessage.ResetConnectionsDisplay(),
                  onToggleDisplayProp: (propId) =>
                    AppMessage.ToggledConnectionsDisplayProp({ propId }),
                  onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
                  onToggleOnlyExpiring: (onlyExpiring) =>
                    AppMessage.ToggledConnectionsOnlyExpiring({ onlyExpiring }),
                  onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
                  onToggleXAnalyticsOptIn: (connectionId, enabled) =>
                    AppMessage.ToggledXAnalyticsOptIn({ connectionId, enabled }),
                  onlyExpiring: model.connectionsOnlyExpiring,
                  openFilterBarMenu: model.openFilterBarMenu,
                  openRowMenuId: model.openRowMenuId,
                  platformFilter: model.connectionsPlatformFilter,
                  searchQuery: model.connectionsSearch,
                  sort: model.connectionsSort,
                  workspace,
                }),
              SettingsGeneral: () =>
                WorkspaceGeneralSettingsView(h, {
                  copiedFieldId: model.copiedFieldId,
                  erasureCompleted: model.erasureCompleted,
                  hostPrefix: runtimeHostPrefix,
                  logoColorDraft: model.wsLogoColorDraft,
                  logoMenuOpen: model.identityMediaMenuOpen,
                  nameDraft: model.wsNameDraft,
                  onChangeLogoColorDraft: (color) =>
                    AppMessage.ChangedWorkspaceLogoColorDraft({ color }),
                  onChangeNameDraft: (name) => AppMessage.ChangedWorkspaceNameDraft({ name }),
                  onChangeSlugDraft: (slug) => AppMessage.ChangedWorkspaceSlugDraft({ slug }),
                  onChangeTimezoneDraft: (timezone) =>
                    AppMessage.ChangedWorkspaceTimezoneDraft({ timezone }),
                  onCloseLogoMenu: AppMessage.ClosedOverlays(),
                  onCopyWorkspaceId: AppMessage.CopiedValue({
                    fieldId: "ws-id",
                    label: "Workspace ID",
                    value: workspace.id,
                  }),
                  onOpenDeleteWorkspaceModal: AppMessage.OpenedModal({ modal: "deleteWorkspace" }),
                  onSaveWorkspaceIdentity: AppMessage.SavedWorkspaceIdentity(),
                  onSaveWorkspaceTimezone: AppMessage.SavedWorkspaceTimezone(),
                  onSelectLogoFile: (filename) =>
                    AppMessage.SelectedIdentityMediaFile({ filename, scope: "workspace" }),
                  onToggleLogoMenu: AppMessage.ToggledIdentityMediaMenu(),
                  slugDraft: model.wsSlugDraft,
                  timezoneDraft: model.wsTimezoneDraft,
                  workspace,
                }),
              SettingsLogs: () =>
                DeveloperLogsSettingsView(h, {
                  activeFilterCategory: model.activeFilterCategory,
                  copiedFieldId: model.copiedFieldId,
                  displayProps: model.devLogsDisplayProps,
                  expandedLogId: model.expandedDevLogId,
                  filterQuery: model.filterPopoverQuery,
                  kindFilter: model.devLogKindFilter,
                  onBackFilterCategory: AppMessage.BackedFilterCategory(),
                  onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
                  onChangeKindFilter: (filter) => AppMessage.ChangedDevLogKindFilter({ filter }),
                  onChangeSearch: (query) => AppMessage.ChangedDevLogSearch({ query }),
                  onChangeSort: (sort) => AppMessage.ChangedDevLogSort({ sort }),
                  onChangeStatusFilter: (filter) =>
                    AppMessage.ChangedDevLogStatusFilter({ filter }),
                  onClearFilters: AppMessage.ClearedDevLogFilters(),
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onCopyLogPayload: (fieldId, label, value) =>
                    AppMessage.CopiedValue({ fieldId, label, value }),
                  onOpenFilterCategory: (categoryId) =>
                    AppMessage.OpenedFilterCategory({ categoryId }),
                  onResetDisplay: AppMessage.ResetDevLogsDisplay(),
                  onToggleDisplayProp: (propId) => AppMessage.ToggledDevLogsDisplayProp({ propId }),
                  onToggleExpandLog: (logId) => AppMessage.ToggledExpandedDevLog({ logId }),
                  onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
                  onToggleVolumeChart: (show) => AppMessage.ToggledDevLogsVolumeChart({ show }),
                  openFilterBarMenu: model.openFilterBarMenu,
                  searchQuery: model.devLogSearch,
                  showVolumeChart: model.devLogsShowChart,
                  sort: model.devLogSort,
                  statusFilter: model.devLogStatusFilter,
                  workspace,
                }),
              SettingsMcp: () => {
                const mcpSnippetMap = buildMcpSnippets(runtimeMcpUrl);

                return DeveloperMcpSettingsView(h, {
                  activeClient: model.mcpClientTab,
                  copiedFieldId: model.copiedFieldId,
                  mcpUrl: runtimeMcpUrl,
                  onCopyEndpoint: AppMessage.CopiedValue({
                    fieldId: "mcp-endpoint",
                    label: "MCP endpoint",
                    value: runtimeMcpUrl,
                  }),
                  onCopySnippet: AppMessage.CopiedValue({
                    fieldId: "mcp-snippet",
                    label: "MCP config",
                    value: mcpSnippetMap[model.mcpClientTab],
                  }),
                  onSelectClient: (client) => AppMessage.ChangedMcpClientTab({ client }),
                });
              },
              SettingsMembers: () =>
                WorkspaceMembersSettingsView(h, {
                  activeFilterCategory: model.activeFilterCategory,
                  activeTab: model.membersTab,
                  displayProps: model.membersDisplayProps,
                  filterQuery: model.filterPopoverQuery,
                  onBackFilterCategory: AppMessage.BackedFilterCategory(),
                  onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
                  onChangeRoleFilter: (filter) => AppMessage.ChangedMembersRoleFilter({ filter }),
                  onChangeSearch: (query) => AppMessage.ChangedMembersSearch({ query }),
                  onChangeSort: (sort) => AppMessage.ChangedMembersSort({ sort }),
                  onClearFilters: AppMessage.ClearedMembersFilters(),
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onCopyInviteLink: (invitationId, email) =>
                    AppMessage.CopiedValue({
                      fieldId: `invite-${invitationId}`,
                      label: "Invite link",
                      value: appUrl(
                        `/invite/${encodeURIComponent(invitationId)}?email=${encodeURIComponent(email)}&workspace=${encodeURIComponent(workspace.id)}`,
                      ),
                    }),
                  onOpenFilterCategory: (categoryId) =>
                    AppMessage.OpenedFilterCategory({ categoryId }),
                  onOpenInviteModal: AppMessage.OpenedModal({ modal: "inviteMember" }),
                  onRemoveMember: (memberId) => AppMessage.RemovedMember({ memberId }),
                  onResetDisplay: AppMessage.ResetMembersDisplay(),
                  onRevokeInvitation: (invitationId) =>
                    AppMessage.RevokedInvitation({ invitationId }),
                  onSelectTab: (tab) => AppMessage.ChangedMembersTab({ tab }),
                  onToggleDisplayProp: (propId) => AppMessage.ToggledMembersDisplayProp({ propId }),
                  onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
                  onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
                  onUpdateMemberRole: (memberId, role) =>
                    AppMessage.UpdatedMemberRole({ memberId, role }),
                  openFilterBarMenu: model.openFilterBarMenu,
                  openRowMenuId: model.openRowMenuId,
                  roleFilter: model.membersRoleFilter,
                  searchQuery: model.membersSearch,
                  sort: model.membersSort,
                  workspace,
                }),
              SettingsOAuthApps: () =>
                DeveloperOAuthAppsSettingsView(h, {
                  copiedFieldId: model.copiedFieldId,
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onCopyClientId: (appId, clientId) =>
                    AppMessage.CopiedValue({
                      fieldId: `oauth-${appId}`,
                      label: "Client ID",
                      value: clientId,
                    }),
                  onDeleteOAuthApp: (appId) => AppMessage.DeletedOAuthApp({ appId }),
                  onOpenRegisterOAuthModal: AppMessage.OpenedModal({ modal: "registerOAuthApp" }),
                  onRevokeOAuthApp: (appId) => AppMessage.RevokedOAuthApp({ appId }),
                  onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
                  openRowMenuId: model.openRowMenuId,
                  workspace,
                }),
              SettingsSecurity: () =>
                WorkspaceSecuritySettingsView(h, {
                  activeFilterCategory: model.activeFilterCategory,
                  auditCategory: model.auditCategory,
                  auditSearch: model.auditSearch,
                  auditSort: model.auditSort,
                  copiedFieldId: model.copiedFieldId,
                  displayProps: model.auditDisplayProps,
                  filterQuery: model.filterPopoverQuery,
                  onBackFilterCategory: AppMessage.BackedFilterCategory(),
                  onChangeAuditCategory: (category) =>
                    AppMessage.ChangedAuditCategory({ category }),
                  onChangeAuditSearch: (query) => AppMessage.ChangedAuditSearch({ query }),
                  onChangeAuditSort: (sort) => AppMessage.ChangedAuditSort({ sort }),
                  onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
                  onChangeSamlCertificateDraft: (value) =>
                    AppMessage.ChangedSamlCertificateDraft({ value }),
                  onChangeSamlDomainDraft: (value) => AppMessage.ChangedSamlDomainDraft({ value }),
                  onChangeSamlEntryPointDraft: (value) =>
                    AppMessage.ChangedSamlEntryPointDraft({ value }),
                  onChangeSamlIssuerDraft: (value) => AppMessage.ChangedSamlIssuerDraft({ value }),
                  onChangeSamlMetadataUrlDraft: (url) =>
                    AppMessage.ChangedSamlMetadataUrlDraft({ url }),
                  onClearAuditFilters: AppMessage.ClearedAuditFilters(),
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onCopySecurityValue: (fieldId, label, value) =>
                    AppMessage.CopiedValue({ fieldId, label, value }),
                  onOpenFilterCategory: (categoryId) =>
                    AppMessage.OpenedFilterCategory({ categoryId }),
                  onResetDisplay: AppMessage.ResetAuditDisplay(),
                  onRotateScimToken: AppMessage.RotatedScimToken(),
                  onSaveSamlConfig: AppMessage.SavedSamlConfig(),
                  onToggleDisplayProp: (propId) => AppMessage.ToggledAuditDisplayProp({ propId }),
                  onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
                  onToggleSamlEnabled: (enabled) => AppMessage.ToggledSamlEnabled({ enabled }),
                  onToggleScimEnabled: (enabled) => AppMessage.ToggledScimEnabled({ enabled }),
                  onVerifySamlDomain: AppMessage.VerifiedSamlDomain(),
                  openFilterBarMenu: model.openFilterBarMenu,
                  samlCertificateDraft: model.samlCertificateDraft,
                  samlDomainDraft: model.samlDomainDraft,
                  samlEntryPointDraft: model.samlEntryPointDraft,
                  samlIssuerDraft: model.samlIssuerDraft,
                  samlMetadataUrlDraft: model.samlMetadataUrlDraft,
                  samlVerifyingDomain: model.samlVerifyingDomain,
                  workspace,
                }),
              SettingsWebhooks: () =>
                DeveloperWebhooksSettingsView(h, {
                  copiedFieldId: model.copiedFieldId,
                  isLiveMode: isLiveMutating(model),
                  onCloseMenus: AppMessage.ClosedOverlays(),
                  onCopySigningSecret: (webhookId) => {
                    const hook = workspace.webhooks.find((item) => item.id === webhookId);

                    return AppMessage.CopiedValue({
                      fieldId: `wh-${webhookId}`,
                      label: "Webhook secret",
                      value: hook?.signingSecret ?? "",
                    });
                  },
                  onDeleteWebhook: (webhookId) => AppMessage.DeletedWebhook({ webhookId }),
                  onOpenCreateWebhookModal: AppMessage.OpenedModal({ modal: "createWebhook" }),
                  onRotateSigningSecret: (webhookId) =>
                    AppMessage.RotatedWebhookSecret({ webhookId }),
                  onSendTestWebhook: (webhookId) => AppMessage.SentTestWebhook({ webhookId }),
                  onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
                  onToggleWebhookActive: (webhookId) =>
                    AppMessage.ToggledWebhookActive({ webhookId }),
                  openRowMenuId: model.openRowMenuId,
                  workspace,
                }),
              Signup: () => null,
              WorkspaceIndex: () => renderPublishContent(),
            }),
          ),
        ],
        expiringConnectionsCount: expiringConnections,
        headerActions,
        mobileMenuOpen: model.mobileMenuOpen,
        navItems,
        onBackToWorkspace: AppMessage.NavigatedBackToWorkspace(),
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
        pageTitle,
        settingsNavItems,
        sidebarMode,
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
      AppModals(h, {
        activeModal: model.activeModal,
        apiKeyName: model.newApiKeyName,
        apiKeyPreset: model.apiKeyPreset,
        apiKeyScopes: model.apiKeyScopes,
        blueskyAppPassword: model.blueskyAppPassword,
        blueskyIdentifier: model.blueskyIdentifier,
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
        onChangeDeleteWorkspacePhrase: (value) =>
          AppMessage.ChangedDeleteWorkspacePhrase({ value }),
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
        onChangeUploadMediaType: (contentType) =>
          AppMessage.ChangedUploadMediaType({ contentType }),
        onChangeWebhookUrl: (url) => AppMessage.ChangedNewWebhookUrl({ url }),
        onClose: AppMessage.ClosedModal(),
        onConfirmCancelPlan: AppMessage.CancelledSubscription(),
        onConfirmDeleteAccount: AppMessage.DeletedAccount(),
        onConfirmDeleteWorkspace: AppMessage.ErasedWorkspace(),
        onConfirmTwoFactorSetup: AppMessage.ConfirmedTwoFactorSetup(),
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
        workspace,
      }),
      PealCommandPalette(h, {
        items: commandItems,
        onChangeQuery: (query) => AppMessage.ChangedCommandQuery({ query }),
        onClose: AppMessage.ClosedOverlays(),
        open: model.commandPaletteOpen,
        query: model.commandQuery,
      }),
      toastStack,
    );
  },
});
