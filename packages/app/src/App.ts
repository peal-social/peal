import { AdNetwork, exceedsSpendCeiling } from "@peal/shared/Ads";
import { MediaType, SocialPlatform } from "@peal/shared/Platforms";
import { isXLinkPostBlocked, PlanTier, XBillingMode } from "@peal/shared/Pricing";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import type {
  PealCommandItem,
  PealFilterBarMenu,
  PealNavItem,
  PealSettingsNavItem,
  PealThemeMode,
} from "@peal/ui/app";
import {
  AppShell,
  cx,
  formatUsdCents,
  initialsOf,
  PealButton,
  PealCard,
  PealCommandPalette,
  PealIcon,
  pealIcons,
  PealToastStack,
} from "@peal/ui/app";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Head, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "effect/ui/html";
import type {
  PublicConnectLinkPayload,
  PublicReviewBatchPayload,
} from "./api/PealBackendClient.ts";
import {
  appUrl,
  EnterpriseBackendStateSchema,
  hostDisplayForRuntime,
  isLiveBrowserSession,
  mcpEndpointForRuntime,
  setActiveBackendWorkspaceId,
} from "./api/PealBackendClient.ts";
import {
  AcceptInvitationCommand,
  ApproveAdChangeCommand,
  BootstrapWorkspaceCommand,
  CancelPostCommand,
  CancelSubscriptionCommand,
  ChangeMemberRoleCommand,
  ConfigureAdAccountWritesCommand,
  ConfigureXGuardrailCommand,
  ConfirmTwoFactorSetupCommand,
  ConnectBlueskyCommand,
  ContinueOAuthAuthorizeCommand,
  CreateApiKeyCommand,
  CreateConnectLinkCommand,
  CreateReviewBatchCommand,
  DeleteByoXAppCommand,
  DeleteMediaAssetCommand,
  DeleteOAuthAppCommand,
  DeleteUserAccountCommand,
  DisconnectAdAccountCommand,
  DisconnectSocialAccountCommand,
  EraseWorkspaceCommand,
  HydrateWorkspaceCommand,
  InviteMemberCommand,
  LoadBrowserSessionCommand,
  LoadPublicConnectCommand,
  LoadPublicReviewCommand,
  OpenBillingPortalCommand,
  PickAndUploadMediaFileCommand,
  ProposeAdChangeCommand,
  RegenerateBackupCodesCommand,
  RegisterOAuthAppCommand,
  RegisterWebhookCommand,
  RejectAdChangeCommand,
  RemoveMemberCommand,
  RemovePaymentMethodCommand,
  RenameWorkspaceCommand,
  RevokeAccountSessionCommand,
  RevokeApiKeyCommand,
  RevokeInvitationCommand,
  RevokeOAuthAppCommand,
  RevokeOtherAccountSessionsCommand,
  RevokeWebhookCommand,
  RollbackAdChangeCommand,
  RotateScimTokenCommand,
  RotateWebhookEndpointCommand,
  SaveByoXAppCommand,
  SavePostCommand,
  SaveSamlConfigCommand,
  SetXAnalyticsOptInCommand,
  SignOutSessionCommand,
  StartAdOAuthCommand,
  StartBillingCheckoutCommand,
  StartPublicConnectAdCommand,
  StartPublicConnectSocialCommand,
  StartSocialAuthCommand,
  StartSocialOAuthCommand,
  SubmitEmailAuthCommand,
  SubmitOAuthConsentCommand,
  SubmitPublicReviewDecisionCommand,
  SubmitSamlSsoCommand,
  ToggleAccountTwoFactorCommand,
  ToggleScimCommand,
  UpdateAccountProfileCommand,
  VerifySamlDomainCommand,
  VerifyTwoFactorCommand,
} from "./app/AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  copyTextSafely,
  dimensionsForMediaType,
  findWorkspaceBySlug,
  formatTodayUtcLabel,
  generateRecoveryCodes,
  isDemoRoute,
  isFilterableRoute,
  isSettingsRoute,
  isStandaloneRoute,
  mergeEnterpriseStateIntoWorkspace,
  modalClosePatch,
  navIdOfRoute,
  overlayClosePatch,
  pageTitleOfRoute,
  planBadgeLabel,
  planShortName,
  postToDraft,
  pushSettingsPage,
  pushWorkspaceSection,
  remainingDaysInCurrentUtcMonth,
  reviewTokenOf,
  sanitizeSlug,
  scheduledLabelForDayOfWeek,
  scopesForPreset,
  settingsNavIdOfRoute,
  stripXLinksForCloud,
  stripXLinksToReply,
  syncSnapshotWorkspace,
  toggleDisplayProp,
  updateActiveWorkspace,
  workspaceSlugOfRoute,
} from "./app/AppHelpers.ts";
import { AdsView } from "./features/ads/AdsView.ts";
import { AnalyticsView, buildOrganicCsv } from "./features/analytics/AnalyticsView.ts";
import { AuthScreenView, InviteAcceptView, OAuthConsentView } from "./features/auth/AuthViews.ts";
import {
  ComposerDraft,
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "./features/composer/ComposerView.ts";
import { defaultMediaDisplayProps, MediaView } from "./features/media/MediaView.ts";
import { allApiKeyScopes, AppModals } from "./features/modals/AppModals.ts";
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
  clearPersistedSessionScope,
  clearUserPersistence,
  clearWorkspacePersistence,
  readDefaultWorkspaceSlug,
  readOnboardingRole,
  readThemePreference,
  readWorkspaceLocalMeta,
  saveDefaultWorkspaceSlug,
  saveOnboardingRole,
  savePersistedSessionScope,
  saveThemePreference,
  saveWorkspaceLocalMeta,
  syncDocumentThemeClass,
} from "./persistence/AppPersistence.ts";
import { AppRoute } from "./routes.ts";
import type { SampleChangeProposal, SamplePost, SampleWorkspace } from "./state/WorkspaceData.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  SampleReviewDecision,
  SampleUserSession,
  SampleWorkspace as SampleWorkspaceSchema,
  WorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "./state/WorkspaceData.ts";
import {
  captureAppEvent,
  captureAppPageview,
  groupAppWorkspace,
  identifyAppUser,
  resetPostHogOnSignOut,
} from "./telemetry/PostHogClient.ts";

const SettingsNavLiteral = Schema.Literals([
  "general",
  "connections",
  "members",
  "billing",
  "security",
  "apiKeys",
  "oauthApps",
  "mcp",
  "webhooks",
  "logs",
  "accountGeneral",
  "accountSecurity",
  "accountAppearance",
  "accountNotifications",
]);

const NotificationKeyLiteral = Schema.Literals([
  "expiringTokens",
  "publishingFailures",
  "reviewDecisions",
  "adProposals",
  "weeklyDigest",
]);

const ActiveModalLiteral = Schema.Literals([
  "none",
  "createWorkspace",
  "clientConnectLink",
  "addConnection",
  "inviteMember",
  "createApiKey",
  "tokenReveal",
  "registerOAuthApp",
  "createWebhook",
  "uploadMedia",
  "deleteWorkspace",
  "deleteAccount",
  "cancelPlan",
  "recoveryCodes",
  "twoFactorSetup",
]);

const ToastItemSchema = Schema.Struct({
  description: Schema.optional(Schema.String),
  id: Schema.String,
  title: Schema.String,
  tone: Schema.Literals(["success", "info", "warning", "danger"]),
});

const OAuthProviderEntrySchema = Schema.Struct({
  configured: Schema.Boolean,
  mode: Schema.String,
});

const AdProviderEntrySchema = Schema.Struct({
  configured: Schema.Boolean,
  developerTokenConfigured: Schema.Boolean,
});

const OAuthProvidersModelSchema = Schema.Struct({
  ads: Schema.Struct({
    google: AdProviderEntrySchema,
    meta: AdProviderEntrySchema,
  }),
  social: Schema.Struct({
    bluesky: OAuthProviderEntrySchema,
    facebook: OAuthProviderEntrySchema,
    instagram: OAuthProviderEntrySchema,
    linkedin: OAuthProviderEntrySchema,
    threads: OAuthProviderEntrySchema,
    tiktok: OAuthProviderEntrySchema,
    x: OAuthProviderEntrySchema,
    youtube: OAuthProviderEntrySchema,
  }),
});

const PublicReviewStateSchema = Schema.Struct({
  decisions: Schema.Array(SampleReviewDecision),
  error: Schema.NullOr(Schema.String),
  loading: Schema.Boolean,
  posts: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      platforms: Schema.Array(SocialPlatform),
      scheduledAtLabel: Schema.String,
      text: Schema.String,
      title: Schema.String,
    }),
  ),
  reviewBatchId: Schema.String,
  title: Schema.String,
  token: Schema.String,
});

const PublicConnectStateSchema = Schema.Struct({
  allowedAdNetworks: Schema.Array(AdNetwork),
  allowedPlatforms: Schema.Array(SocialPlatform),
  connectedAdNetworks: Schema.Array(AdNetwork),
  connectedPlatforms: Schema.Array(SocialPlatform),
  error: Schema.NullOr(Schema.String),
  label: Schema.String,
  loading: Schema.Boolean,
  token: Schema.String,
});

const triggerCsvBlobDownload = (csv: string, filename: string): void => {
  if (typeof globalThis.document === "undefined" || typeof globalThis.URL === "undefined") {
    return;
  }

  try {
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const objectUrl = globalThis.URL.createObjectURL(blob);
    const link = globalThis.document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.click();
    globalThis.URL.revokeObjectURL(objectUrl);
  } catch {
    // Ignore download failures in headless/non-DOM environments.
  }
};

const readBrowserSearchParams = (): URLSearchParams => {
  const search = globalThis.window?.location?.search ?? "";

  return new URLSearchParams(search);
};

const extractPendingOAuthQueryFromWindow = (): string => {
  const raw = (globalThis.window?.location?.search ?? "").replace(/^\?/u, "");
  if (raw.includes("response_type=") || raw.includes("client_id=") || raw.includes("sig=")) {
    return raw;
  }

  return "";
};

const toSubscribableWebhookEvents = (
  rawEvents: readonly string[],
): readonly SubscribableEventType[] => {
  const result: SubscribableEventType[] = [];
  for (const name of rawEvents) {
    const decoded = Schema.decodeUnknownOption(SubscribableEventType)(name);
    if (Option.isSome(decoded)) {
      result.push(decoded.value);
    }
  }

  return result.length > 0 ? result : ["post.published"];
};

const normalizeMediaTypeValue = (mimeType: string): MediaType => {
  const decoded = Schema.decodeUnknownOption(MediaType)(mimeType);

  return Option.isSome(decoded) ? decoded.value : "image/png";
};

export const AppMessage = UiSchema.TaggedEnum({
  AcceptedInvitation: {},
  AccountDeletedRemote: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
  },
  ApiKeyCreatedRemote: {
    createdAt: Schema.String,
    error: Schema.NullOr(Schema.String),
    id: Schema.String,
    name: Schema.String,
    ok: Schema.Boolean,
    prefix: Schema.String,
    scopes: Schema.Array(Schema.String),
    secret: Schema.String,
  },
  ApprovedAdProposal: { proposalId: Schema.String },
  AttachedMediaToComposer: { assetId: Schema.String },
  BackedFilterCategory: {},
  BrowserSessionHydrated: {
    authenticated: Schema.Boolean,
    billingEnabled: Schema.NullOr(Schema.Boolean),
    email: Schema.NullOr(Schema.String),
    githubEnabled: Schema.Boolean,
    googleEnabled: Schema.Boolean,
    name: Schema.NullOr(Schema.String),
    oauthProviders: Schema.NullOr(OAuthProvidersModelSchema),
    sessions: Schema.Array(SampleUserSession),
    twoFactorEnabled: Schema.Boolean,
    userId: Schema.NullOr(Schema.String),
    workspaces: Schema.Array(SampleWorkspaceSchema),
  },
  ByoXAppUpdatedRemote: {
    clientId: Schema.NullOr(Schema.String),
    configured: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
  },
  CancelledSubscription: {},
  CancelledTwoFactor: {},
  ChangedAccountAvatarDraft: { initials: Schema.String },
  ChangedAccountDefaultWorkspaceDraft: { slug: Schema.String },
  ChangedAccountEmailDraft: { email: Schema.String },
  ChangedAccountMfaPasswordDraft: { value: Schema.String },
  ChangedAccountNameDraft: { name: Schema.String },
  ChangedAdAccountDailyCap: { accountId: Schema.String, dollars: Schema.String },
  ChangedAdAccountMonthlyCeiling: { accountId: Schema.String, dollars: Schema.String },
  ChangedAdsMetric: { metric: Schema.Literals(["spend", "clicks", "conversions"]) },
  ChangedAdsTab: { tab: Schema.Literals(["overview", "queue", "accounts"]) },
  ChangedAnalyticsMetric: { metric: Schema.Literals(["impressions", "engagements", "clicks"]) },
  ChangedAnalyticsOriginFilter: { filter: Schema.Literals(["all", "peal", "native"]) },
  ChangedAuditCategory: {
    category: Schema.Literals(["all", "ads", "auth", "keys", "connections", "workspace"]),
  },
  ChangedAuditSearch: { query: Schema.String },
  ChangedAuditSort: { sort: Schema.Literals(["newest", "actor"]) },
  ChangedAuthEmail: { value: Schema.String },
  ChangedAuthName: { value: Schema.String },
  ChangedAuthPassword: { value: Schema.String },
  ChangedAuthSamlDomain: { value: Schema.String },
  ChangedAuthTwoFactorCode: { value: Schema.String },
  ChangedBlueskyAppPassword: { value: Schema.String },
  ChangedBlueskyIdentifier: { value: Schema.String },
  ChangedByoXClientId: { value: Schema.String },
  ChangedByoXClientSecret: { value: Schema.String },
  ChangedCalendarRange: { range: Schema.Literals(["week", "month"]) },
  ChangedChartRange: { range: Schema.Literals(["7d", "14d", "30d"]) },
  ChangedCommandQuery: { query: Schema.String },
  ChangedComposerDay: { day: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) },
  ChangedComposerFirstComment: { value: Schema.String },
  ChangedComposerInstagramFormat: { format: Schema.Literals(["feed", "reel", "story"]) },
  ChangedComposerScheduledAt: { value: Schema.String },
  ChangedComposerText: { value: Schema.String },
  ChangedComposerThreadFollowUp: { value: Schema.String },
  ChangedComposerTiktokMode: { mode: Schema.Literals(["directPost", "draftInbox"]) },
  ChangedComposerTitle: { value: Schema.String },
  ChangedComposerXOverride: { value: Schema.String },
  ChangedConnectionsHealthFilter: {
    filter: Schema.Literals(["all", "connected", "expiringSoon", "reconnectRequired"]),
  },
  ChangedConnectionsPlatformFilter: {
    filter: Schema.Union([Schema.Literal("all"), SocialPlatform]),
  },
  ChangedConnectionsSearch: { query: Schema.String },
  ChangedConnectionsSort: { sort: Schema.Literals(["name", "expiry", "platform"]) },
  ChangedDeleteAccountConfirm: { value: Schema.String },
  ChangedDeleteAccountPassword: { value: Schema.String },
  ChangedDeleteWorkspacePhrase: { value: Schema.String },
  ChangedDeleteWorkspaceSlug: { value: Schema.String },
  ChangedDevLogKindFilter: { filter: Schema.Literals(["all", "api", "webhook"]) },
  ChangedDevLogSearch: { query: Schema.String },
  ChangedDevLogSort: { sort: Schema.Literals(["newest", "latency"]) },
  ChangedDevLogStatusFilter: { filter: Schema.Literals(["all", "2xx", "errors"]) },
  ChangedFilterPopoverQuery: { query: Schema.String },
  ChangedInviteEmail: { email: Schema.String },
  ChangedInviteRole: { role: Schema.Literals(["owner", "editor", "approver"]) },
  ChangedMcpClientTab: { client: Schema.Literals(["claude", "cursor", "codex", "generic"]) },
  ChangedMediaFilter: { filter: Schema.Literals(["all", "document", "image", "video"]) },
  ChangedMediaLayout: { layout: Schema.Literals(["grid", "list"]) },
  ChangedMediaSearch: { query: Schema.String },
  ChangedMediaSort: { sort: Schema.Literals(["name", "largest", "smallest"]) },
  ChangedMembersRoleFilter: { filter: Schema.Literals(["all", "owner", "editor", "approver"]) },
  ChangedMembersSearch: { query: Schema.String },
  ChangedMembersSort: { sort: Schema.Literals(["name", "role"]) },
  ChangedMembersTab: { tab: Schema.Literals(["members", "invitations"]) },
  ChangedNewApiKeyName: { name: Schema.String },
  ChangedNewOAuthAppName: { name: Schema.String },
  ChangedNewOAuthRedirectUri: { uri: Schema.String },
  ChangedNewWebhookUrl: { url: Schema.String },
  ChangedNewWorkspaceName: { name: Schema.String },
  ChangedNewWorkspaceSlug: { slug: Schema.String },
  ChangedOnboardingWorkspaceName: { name: Schema.String },
  ChangedPlanTier: { tier: PlanTier },
  ChangedPreviewPlatform: { platform: SocialPlatform },
  ChangedPublishDensity: { density: Schema.Literals(["cards", "rows"]) },
  ChangedPublishPlatformFilter: {
    filter: Schema.Union([Schema.Literal("all"), SocialPlatform]),
  },
  ChangedPublishSearchQuery: { query: Schema.String },
  ChangedPublishSort: { sort: Schema.Literals(["soonest", "latest", "status", "title"]) },
  ChangedPublishStatusFilter: {
    filter: Schema.Literals(["all", "draft", "inReview", "scheduled", "published", "failed"]),
  },
  ChangedPublishViewMode: { view: Schema.Literals(["list", "calendar"]) },
  ChangedReviewComment: { comment: Schema.String, postId: Schema.String },
  ChangedReviewerName: { name: Schema.String },
  ChangedRoute: { route: AppRoute },
  ChangedSamlCertificateDraft: { value: Schema.String },
  ChangedSamlDomainDraft: { value: Schema.String },
  ChangedSamlEntryPointDraft: { value: Schema.String },
  ChangedSamlIssuerDraft: { value: Schema.String },
  ChangedSamlMetadataUrlDraft: { url: Schema.String },
  ChangedSystemTheme: { dark: Schema.Boolean },
  ChangedTheme: { theme: Schema.Literals(["system", "light", "dark"]) },
  ChangedTwoFactorSetupCode: { value: Schema.String },
  ChangedUploadAltText: { value: Schema.String },
  ChangedUploadFilename: { value: Schema.String },
  ChangedUploadMediaType: { contentType: MediaType },
  ChangedWorkspaceLogoColorDraft: { color: Schema.String },
  ChangedWorkspaceNameDraft: { name: Schema.String },
  ChangedWorkspaceSlugDraft: { slug: Schema.String },
  ChangedWorkspaceTimezoneDraft: { timezone: Schema.String },
  ChangedXBillingMode: { mode: XBillingMode },
  ChangedXMonthlyCapDollars: { dollars: Schema.String },
  ClearedAuditFilters: {},
  ClearedConnectionsFilters: {},
  ClearedDevLogFilters: {},
  ClearedMediaFilters: {},
  ClearedMembersFilters: {},
  ClearedPublishFilters: {},
  ClientConnectLinkCreated: {
    connectUrl: Schema.String,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
  },
  ClosedComposer: {},
  ClosedModal: {},
  ClosedOverlays: {},
  CommittedXMonthlyCap: {},
  ConfirmedTwoFactorSetup: {},
  ConnectedClientAdNetwork: { network: AdNetwork },
  ConnectedClientPlatform: { platform: SocialPlatform },
  CopiedValue: { fieldId: Schema.String, label: Schema.String, value: Schema.String },
  CreatedApiKey: {},
  CreatedBoostProposal: { postId: Schema.String },
  CreatedMediaAsset: {},
  CreatedOAuthApp: {},
  CreatedWebhookEndpoint: {},
  CreatedWorkspace: {},
  DeletedAccount: {},
  DeletedMediaAsset: { assetId: Schema.String },
  DeletedOAuthApp: { appId: Schema.String },
  DeletedPost: { postId: Schema.String },
  DeletedWebhook: { webhookId: Schema.String },
  DisconnectedAdAccount: { accountId: Schema.String },
  DisconnectedConnection: { connectionId: Schema.String },
  DismissedBoostPrompt: {},
  DismissedSampleBanner: {},
  DismissedToast: { id: Schema.String },
  DownloadedAnalyticsCsv: {},
  DuplicatedPost: { postId: Schema.String },
  EmailAuthCompleted: {
    authenticated: Schema.Boolean,
    billingEnabled: Schema.NullOr(Schema.Boolean),
    email: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    githubEnabled: Schema.Boolean,
    googleEnabled: Schema.Boolean,
    name: Schema.NullOr(Schema.String),
    oauthProviders: Schema.NullOr(OAuthProvidersModelSchema),
    ok: Schema.Boolean,
    redirected: Schema.optional(Schema.Boolean),
    requiresEmailVerification: Schema.optional(Schema.Boolean),
    sessions: Schema.Array(SampleUserSession),
    twoFactorEnabled: Schema.Boolean,
    twoFactorRequired: Schema.Boolean,
    userId: Schema.NullOr(Schema.String),
    workspaces: Schema.Array(SampleWorkspaceSchema),
  },
  EnterpriseStateHydrated: {
    authoritative: Schema.optional(Schema.Boolean),
    error: Schema.optional(Schema.NullOr(Schema.String)),
    notice: Schema.optional(Schema.NullOr(Schema.String)),
    state: Schema.Unknown,
    workspaceId: Schema.String,
  },
  EnteredDemoMode: {},
  ErasedWorkspace: {},
  HoveredChartPoint: { index: Schema.NullOr(Schema.Finite) },
  InvitationAccepted: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    workspaceId: Schema.String,
  },
  InvitedMember: {},
  MediaFileUploadFailed: {
    error: Schema.String,
    filename: Schema.String,
  },
  MediaFileUploaded: {
    altText: Schema.String,
    byteSize: Schema.Finite,
    filename: Schema.String,
    mediaAssetId: Schema.String,
    mimeType: Schema.String,
    publicUrl: Schema.String,
  },
  MovedXLinkToSelfReply: {},
  NavigatedAuthMode: { mode: Schema.Literals(["login", "signup"]) },
  NavigatedBackToWorkspace: {},
  NavigatedToLogin: {},
  NavigatedToSection: {
    section: Schema.Literals(["publish", "media", "analytics", "ads", "settings"]),
  },
  NavigatedToSettings: { page: SettingsNavLiteral },
  OAuthAppRegisteredRemote: {
    clientId: Schema.String,
    clientSecret: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    id: Schema.String,
    name: Schema.String,
    ok: Schema.Boolean,
    redirectUri: Schema.String,
    scopes: Schema.Array(Schema.String),
  },
  OAuthConsentCompleted: {
    accepted: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    redirected: Schema.optional(Schema.Boolean),
  },
  OpenedBillingPortal: {},
  OpenedBoostForPost: { postId: Schema.String },
  OpenedClientConnectPreview: {},
  OpenedFilterCategory: { categoryId: Schema.String },
  OpenedFilterShortcut: {},
  OpenedModal: { modal: ActiveModalLiteral },
  OpenedNewPost: {},
  OpenedNewPostForDay: { day: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) },
  OpenedPostInComposer: { postId: Schema.String },
  OpenedReviewBatchPreview: {},
  PickedUploadFile: {},
  PostSavedRemote: {
    draft: ComposerDraft,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    postId: Schema.String,
    status: Schema.Literals(["draft", "inReview", "scheduled"]),
  },
  PressedEscape: {},
  PublicConnectLoaded: {
    allowedAdNetworks: Schema.Array(AdNetwork),
    allowedPlatforms: Schema.Array(SocialPlatform),
    error: Schema.NullOr(Schema.String),
    label: Schema.String,
    ok: Schema.Boolean,
    token: Schema.String,
  },
  PublicReviewLoaded: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    posts: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        platforms: Schema.Array(SocialPlatform),
        scheduledAtLabel: Schema.String,
        text: Schema.String,
        title: Schema.String,
      }),
    ),
    reviewBatchId: Schema.String,
    title: Schema.String,
    token: Schema.String,
  },
  ReconnectedConnection: { connectionId: Schema.String },
  RecordedReviewDecision: {
    decision: Schema.Literals(["approved", "changesRequested"]),
    postId: Schema.String,
  },
  RegeneratedRecoveryCodes: {},
  RejectedAdProposal: { proposalId: Schema.String },
  RemoteActionCompleted: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    successMessage: Schema.NullOr(Schema.String),
  },
  RemoteBackupCodesCompleted: {
    backupCodes: Schema.Array(Schema.String),
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
  },
  RemoteMfaToggleCompleted: {
    backupCodes: Schema.Array(Schema.String),
    enabled: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    pendingVerification: Schema.optional(Schema.Boolean),
    totpUri: Schema.optional(Schema.String),
  },
  RemoteMfaVerifiedCompleted: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
  },
  RemoteWebhookCreated: {
    endpointId: Schema.String,
    error: Schema.NullOr(Schema.String),
    events: Schema.Array(Schema.String),
    ok: Schema.Boolean,
    secret: Schema.String,
    url: Schema.String,
  },
  RemoteWorkspaceBootstrapped: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    workspace: Schema.NullOr(SampleWorkspaceSchema),
  },
  RemovedByoXApp: {},
  RemovedMember: { memberId: Schema.String },
  RemovedPaymentMethod: {},
  RemovedXLinksForCloud: {},
  ResetAuditDisplay: {},
  ResetClientConnectLink: {},
  ResetConnectionsDisplay: {},
  ResetDevLogsDisplay: {},
  ResetMediaDisplay: {},
  ResetMembersDisplay: {},
  ResetPublishDisplay: {},
  RetriedFailedPost: { postId: Schema.String },
  ReviewBatchCreated: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    reviewUrl: Schema.String,
  },
  RevokedAllOtherSessions: {},
  RevokedApiKey: { keyId: Schema.String },
  RevokedInvitation: { invitationId: Schema.String },
  RevokedOAuthApp: { appId: Schema.String },
  RevokedSession: { sessionId: Schema.String },
  RolledBackAdProposal: { proposalId: Schema.String },
  RotatedScimToken: {},
  RotatedWebhookSecret: { webhookId: Schema.String },
  SamlDomainVerifiedRemote: {
    error: Schema.NullOr(Schema.String),
    reason: Schema.NullOr(Schema.String),
    state: Schema.Unknown,
    verified: Schema.Boolean,
    workspaceId: Schema.String,
  },
  SamlSsoCompleted: { error: Schema.NullOr(Schema.String), ok: Schema.Boolean },
  SavedAccountDefaultWorkspace: {},
  SavedAccountIdentity: {},
  SavedAdAccountCaps: { accountId: Schema.String },
  SavedByoXApp: {},
  SavedComposerPost: { status: Schema.Literals(["draft", "inReview", "scheduled"]) },
  SavedSamlConfig: {},
  SavedWorkspaceIdentity: {},
  SavedWorkspaceTimezone: {},
  ScimTokenRotatedRemote: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    token: Schema.String,
    tokenPrefix: Schema.String,
  },
  SelectedApiKeyPreset: { preset: Schema.Literals(["all", "readOnly", "restricted"]) },
  SelectedIdentityMediaFile: {
    filename: Schema.String,
    scope: Schema.Literals(["workspace", "account"]),
  },
  SelectedOnboardingRole: { role: Schema.Literals(["creator", "agency"]) },
  SelectedWorkspace: { workspaceId: Schema.String },
  SentTestWebhook: { webhookId: Schema.String },
  SignedOut: {},
  StartedAdOAuth: { network: AdNetwork },
  StartedSocialAuth: { provider: Schema.Literals(["google", "github"]) },
  SteppedCalendarPeriod: { delta: Schema.Literals([-1, 0, 1]) },
  SubmittedBlueskyConnect: {},
  SubmittedEmailAuth: {},
  SubmittedOAuthConsent: { accept: Schema.Boolean },
  SubmittedSamlSso: {},
  SubmittedTwoFactor: {},
  SwitchedWelcomeAccount: {},
  ToggledAccountMfa: { enabled: Schema.Boolean },
  ToggledAccountNotification: { enabled: Schema.Boolean, key: NotificationKeyLiteral },
  ToggledAccountOAuthProvider: { provider: Schema.Literals(["google", "github"]) },
  ToggledAdAccountWrites: { accountId: Schema.String, enableWrites: Schema.Boolean },
  ToggledAnalyticsCsvPreview: {},
  ToggledApiKeyScope: { scope: Schema.String },
  ToggledAuditDisplayProp: { propId: Schema.String },
  ToggledCommandPalette: {},
  ToggledComposerMedia: { mediaId: Schema.String },
  ToggledComposerPlatform: { platform: SocialPlatform },
  ToggledComposerXLinkCap: { confirmed: Schema.Boolean },
  ToggledConnectionsDisplayProp: { propId: Schema.String },
  ToggledConnectionsOnlyExpiring: { onlyExpiring: Schema.Boolean },
  ToggledDevLogsDisplayProp: { propId: Schema.String },
  ToggledDevLogsVolumeChart: { show: Schema.Boolean },
  ToggledExpandedDevLog: { logId: Schema.String },
  ToggledFilterBarMenu: { menu: Schema.Literals(["filter", "display"]) },
  ToggledIdentityMediaMenu: {},
  ToggledMcpSnippet: {},
  ToggledMediaDisplayProp: { propId: Schema.String },
  ToggledMembersDisplayProp: { propId: Schema.String },
  ToggledMobileMenu: {},
  ToggledPublishDisplayProp: { propId: Schema.String },
  ToggledPublishShowPublished: { show: Schema.Boolean },
  ToggledRowMenu: { rowId: Schema.String },
  ToggledSamlEnabled: { enabled: Schema.Boolean },
  ToggledScimEnabled: { enabled: Schema.Boolean },
  ToggledTheme: {},
  ToggledTwoFactorBackupMode: {},
  ToggledUserMenu: {},
  ToggledWebhookActive: { webhookId: Schema.String },
  ToggledWebhookEvent: { eventName: Schema.String },
  ToggledWelcomeHelp: {},
  ToggledWorkspaceMenu: {},
  ToggledXAnalyticsOptIn: { connectionId: Schema.String, enabled: Schema.Boolean },
  UpdatedMediaAltText: { altText: Schema.String, assetId: Schema.String },
  UpdatedMemberRole: {
    memberId: Schema.String,
    role: Schema.Literals(["owner", "editor", "approver"]),
  },
  VerifiedSamlDomain: {},
  WebhookRotatedRemote: {
    error: Schema.NullOr(Schema.String),
    newEndpointId: Schema.String,
    ok: Schema.Boolean,
    oldEndpointId: Schema.String,
    secret: Schema.String,
  },
  WorkspaceErasedRemote: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    workspaceId: Schema.String,
  },
  WorkspaceHydratedRemote: {
    workspace: SampleWorkspaceSchema,
  },
});

export type AppMessage = typeof AppMessage.Type;

const AppModel = Schema.Struct({
  accountDeleted: Schema.Boolean,
  acctAvatarDraft: Schema.String,
  acctDefaultWorkspaceDraft: Schema.String,
  acctEmailDraft: Schema.String,
  acctMfaPasswordDraft: Schema.String,
  acctNameDraft: Schema.String,
  activeFilterCategory: Schema.NullOr(Schema.String),
  activeModal: ActiveModalLiteral,
  adDailyCapDrafts: Schema.Record(Schema.String, Schema.String),
  adMonthlyCeilingDrafts: Schema.Record(Schema.String, Schema.String),
  adsMetric: Schema.Literals(["spend", "clicks", "conversions"]),
  adsTab: Schema.Literals(["overview", "queue", "accounts"]),
  analyticsCsvOpen: Schema.Boolean,
  analyticsMetric: Schema.Literals(["impressions", "engagements", "clicks"]),
  analyticsOriginFilter: Schema.Literals(["all", "peal", "native"]),
  apiKeyPreset: Schema.Literals(["all", "readOnly", "restricted"]),
  apiKeyScopes: Schema.Array(Schema.String),
  auditCategory: Schema.Literals(["all", "ads", "auth", "keys", "connections", "workspace"]),
  auditDisplayProps: Schema.Array(Schema.String),
  auditSearch: Schema.String,
  auditSort: Schema.Literals(["newest", "actor"]),
  authEmail: Schema.String,
  authError: Schema.NullOr(Schema.String),
  authName: Schema.String,
  authNotice: Schema.NullOr(Schema.String),
  authPassword: Schema.String,
  authSamlDomain: Schema.String,
  authStatus: Schema.Literals(["checking", "authenticated", "unauthenticated"]),
  authSubmitting: Schema.Boolean,
  authTwoFactorCode: Schema.String,
  authTwoFactorRequired: Schema.Boolean,
  authTwoFactorUseBackup: Schema.Boolean,
  blueskyAppPassword: Schema.String,
  blueskyIdentifier: Schema.String,
  boostPostId: Schema.NullOr(Schema.String),
  byoXClientIdDraft: Schema.String,
  byoXClientSecretDraft: Schema.String,
  calendarPeriodOffset: Schema.Finite,
  calendarRange: Schema.Literals(["week", "month"]),
  chartRange: Schema.Literals(["7d", "14d", "30d"]),
  commandPaletteOpen: Schema.Boolean,
  commandQuery: Schema.String,
  composerDraft: ComposerDraft,
  composerPreviewPlatform: Schema.NullOr(SocialPlatform),
  composerSavedNotice: Schema.NullOr(Schema.String),
  connectionsDisplayProps: Schema.Array(Schema.String),
  connectionsHealthFilter: Schema.Literals([
    "all",
    "connected",
    "expiringSoon",
    "reconnectRequired",
  ]),
  connectionsOnlyExpiring: Schema.Boolean,
  connectionsPlatformFilter: Schema.Union([Schema.Literal("all"), SocialPlatform]),
  connectionsSearch: Schema.String,
  connectionsSort: Schema.Literals(["name", "expiry", "platform"]),
  copiedFieldId: Schema.NullOr(Schema.String),
  deleteAccountConfirm: Schema.String,
  deleteAccountPassword: Schema.String,
  deleteWorkspacePhrase: Schema.String,
  deleteWorkspaceSlugConfirm: Schema.String,
  devLogKindFilter: Schema.Literals(["all", "api", "webhook"]),
  devLogSearch: Schema.String,
  devLogSort: Schema.Literals(["newest", "latency"]),
  devLogStatusFilter: Schema.Literals(["all", "2xx", "errors"]),
  devLogsDisplayProps: Schema.Array(Schema.String),
  devLogsShowChart: Schema.Boolean,
  erasureCompleted: Schema.Boolean,
  expandedDevLogId: Schema.NullOr(Schema.String),
  filterPopoverQuery: Schema.String,
  githubAuthEnabled: Schema.Boolean,
  googleAuthEnabled: Schema.Boolean,
  hoveredChartIndex: Schema.NullOr(Schema.Finite),
  identityMediaMenuOpen: Schema.Boolean,
  inviteEmail: Schema.String,
  inviteRole: Schema.Literals(["owner", "editor", "approver"]),
  isDemoMode: Schema.Boolean,
  mcpClientTab: Schema.Literals(["claude", "cursor", "codex", "generic"]),
  mcpSnippetOpen: Schema.Boolean,
  mediaDisplayProps: Schema.Array(Schema.String),
  mediaFilter: Schema.Literals(["all", "document", "image", "video"]),
  mediaLayout: Schema.Literals(["grid", "list"]),
  mediaSearch: Schema.String,
  mediaSort: Schema.Literals(["name", "largest", "smallest"]),
  membersDisplayProps: Schema.Array(Schema.String),
  membersRoleFilter: Schema.Literals(["all", "owner", "editor", "approver"]),
  membersSearch: Schema.String,
  membersSort: Schema.Literals(["name", "role"]),
  membersTab: Schema.Literals(["members", "invitations"]),
  mobileMenuOpen: Schema.Boolean,
  modalSubmitting: Schema.Boolean,
  newApiKeyName: Schema.String,
  newOAuthAppName: Schema.String,
  newOAuthRedirectUri: Schema.String,
  newWebhookEvents: Schema.Array(Schema.String),
  newWebhookUrl: Schema.String,
  newWorkspaceName: Schema.String,
  newWorkspaceSlug: Schema.String,
  nextSeq: Schema.Finite,
  oauthProviders: Schema.NullOr(OAuthProvidersModelSchema),
  onboardingRole: Schema.NullOr(Schema.Literals(["creator", "agency"])),
  onboardingWorkspaceName: Schema.String,
  openFilterBarMenu: Schema.NullOr(Schema.Literals(["filter", "display"])),
  openRowMenuId: Schema.NullOr(Schema.String),
  pendingMfaBackupCodes: Schema.Array(Schema.String),
  pendingMfaTotpUri: Schema.String,
  pendingOAuthQuery: Schema.String,
  publicConnect: Schema.NullOr(PublicConnectStateSchema),
  publicReview: Schema.NullOr(PublicReviewStateSchema),
  publishDensity: Schema.Literals(["cards", "rows"]),
  publishDisplayProps: Schema.Array(Schema.String),
  publishPlatformFilter: Schema.Union([Schema.Literal("all"), SocialPlatform]),
  publishSearchQuery: Schema.String,
  publishShowPublished: Schema.Boolean,
  publishSort: Schema.Literals(["soonest", "latest", "status", "title"]),
  publishStatusFilter: Schema.Literals([
    "all",
    "draft",
    "inReview",
    "scheduled",
    "published",
    "failed",
  ]),
  publishViewMode: Schema.Literals(["list", "calendar"]),
  recoveryCodes: Schema.Array(Schema.String),
  revealTokenLabel: Schema.String,
  revealTokenValue: Schema.String,
  reviewCommentDrafts: Schema.Record(Schema.String, Schema.String),
  reviewerName: Schema.String,
  route: AppRoute,
  samlCertificateDraft: Schema.String,
  samlDomainDraft: Schema.String,
  samlEntryPointDraft: Schema.String,
  samlIssuerDraft: Schema.String,
  samlMetadataUrlDraft: Schema.String,
  samlVerifyingDomain: Schema.Boolean,
  serverBillingEnabled: Schema.NullOr(Schema.Boolean),
  snapshot: WorkspaceSnapshot,
  systemDark: Schema.Boolean,
  theme: Schema.Literals(["system", "light", "dark"]),
  toasts: Schema.Array(ToastItemSchema),
  twoFactorSetupCode: Schema.String,
  twoFactorSetupError: Schema.NullOr(Schema.String),
  uploadAltText: Schema.String,
  uploadFilename: Schema.String,
  uploadMediaType: MediaType,
  userMenuOpen: Schema.Boolean,
  welcomeHelpOpen: Schema.Boolean,
  welcomeSwitchNotice: Schema.Boolean,
  workspaceMenuOpen: Schema.Boolean,
  wsLogoColorDraft: Schema.String,
  wsNameDraft: Schema.String,
  wsSlugDraft: Schema.String,
  wsTimezoneDraft: Schema.String,
  xMonthlyCapDraft: Schema.String,
});

type AppModel = typeof AppModel.Type;

const isLiveMutating = (model: { readonly isDemoMode: boolean }): boolean =>
  isLiveBrowserSession() && !model.isDemoMode;

const isPublicUnauthRoute = (route: AppRoute): boolean =>
  route._tag === "Login" ||
  route._tag === "Signup" ||
  route._tag === "Review" ||
  route._tag === "Connect" ||
  route._tag === "Invite" ||
  isDemoRoute(route);

const readInitialSystemDark = (): boolean => {
  try {
    return globalThis.window?.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
  } catch {
    return false;
  }
};

const currentBrowserRelativePath = (route: AppRoute): string => {
  if (typeof globalThis.window !== "undefined") {
    const { pathname, search } = globalThis.window.location;
    if (pathname.startsWith("/") && !pathname.startsWith("//")) {
      return `${pathname}${search}`;
    }
  }

  return AppRoute.printPath(route);
};

interface ParsedConnectedSearch {
  readonly adNetworks: readonly AdNetwork[];
  readonly oauthError: string | null;
  readonly platforms: readonly SocialPlatform[];
}

const parseConnectedFromLocationSearch = (): ParsedConnectedSearch => {
  if (typeof globalThis.window === "undefined") {
    return { adNetworks: [], oauthError: null, platforms: [] };
  }

  const params = new URLSearchParams(globalThis.window.location.search);
  const connectedRaw = params.get("connected")?.trim() ?? "";
  const oauthErrorRaw = params.get("oauth_error")?.trim() ?? "";
  const platforms: SocialPlatform[] = [];
  const adNetworks: AdNetwork[] = [];

  if (connectedRaw.length > 0) {
    const social = Schema.decodeUnknownOption(SocialPlatform)(connectedRaw);
    if (Option.isSome(social)) {
      platforms.push(social.value);
    }

    const adNet = Schema.decodeUnknownOption(AdNetwork)(connectedRaw);
    if (Option.isSome(adNet)) {
      adNetworks.push(adNet.value);
    }
  }

  return {
    adNetworks,
    oauthError: oauthErrorRaw.length > 0 ? oauthErrorRaw : null,
    platforms,
  };
};

const persistWorkspaceLocalMeta = (userId: string, workspace: SampleWorkspace): void => {
  if (userId.trim().length === 0 || workspace.id.trim().length === 0) {
    return;
  }

  const postMetaById: Record<
    string,
    {
      readonly firstComment: string;
      readonly linkedAdCampaignId: string | null;
      readonly liveVerified: boolean;
      readonly liveVerifiedNote: string | null;
      readonly sortOrder: number;
      readonly title: string;
      readonly xThreadFollowUpOverride?: string;
    }
  > = {};

  for (const post of workspace.posts) {
    postMetaById[post.id] = {
      firstComment: post.firstComment,
      linkedAdCampaignId: post.linkedAdCampaignId,
      liveVerified: post.liveVerified,
      liveVerifiedNote: post.liveVerifiedNote,
      sortOrder: post.sortOrder,
      title: post.title,
      ...(post.xThreadFollowUpOverride !== undefined
        ? { xThreadFollowUpOverride: post.xThreadFollowUpOverride }
        : {}),
    };
  }

  saveWorkspaceLocalMeta(userId, workspace.id, {
    clientConnectLink: workspace.clientConnectLink,
    logoColor: workspace.logoColor,
    mediaAssets: [...workspace.mediaAssets],
    postMetaById,
    reviewShareLink: workspace.reviewShareLink,
    webhooks: [...workspace.webhooks],
  });
};

const mergeHydratedWorkspace = (
  userId: string,
  existing: SampleWorkspace | undefined,
  incoming: SampleWorkspace,
): SampleWorkspace => {
  const persisted = readWorkspaceLocalMeta(userId, incoming.id);
  const existingPostsById = new Map((existing?.posts ?? []).map((post) => [post.id, post]));
  const persistedPostMeta = persisted?.postMetaById ?? {};

  const mergedPosts = incoming.posts.map((post) => {
    const localPost = existingPostsById.get(post.id);
    const savedMeta = persistedPostMeta[post.id];

    const xFollowUpOverride =
      localPost?.xThreadFollowUpOverride ?? savedMeta?.xThreadFollowUpOverride;

    return {
      ...post,
      firstComment: localPost?.firstComment || savedMeta?.firstComment || post.firstComment,
      linkedAdCampaignId:
        localPost?.linkedAdCampaignId ?? savedMeta?.linkedAdCampaignId ?? post.linkedAdCampaignId,
      liveVerified: localPost?.liveVerified ?? savedMeta?.liveVerified ?? post.liveVerified,
      liveVerifiedNote:
        localPost?.liveVerifiedNote ?? savedMeta?.liveVerifiedNote ?? post.liveVerifiedNote,
      sortOrder: localPost?.sortOrder ?? savedMeta?.sortOrder ?? post.sortOrder,
      title:
        (localPost?.title && localPost.title !== "Untitled post" ? localPost.title : undefined) ??
        (savedMeta?.title && savedMeta.title !== "Untitled post" ? savedMeta.title : undefined) ??
        post.title,
      ...(xFollowUpOverride !== undefined ? { xThreadFollowUpOverride: xFollowUpOverride } : {}),
    };
  });

  let mergedMedia = persisted?.mediaAssets ?? [];
  if (incoming.mediaAssets.length > 0) {
    mergedMedia = incoming.mediaAssets;
  } else if (existing !== undefined && existing.mediaAssets.length > 0) {
    mergedMedia = existing.mediaAssets;
  }

  let mergedWebhooks = persisted?.webhooks ?? [];
  if (incoming.webhooks.length > 0) {
    mergedWebhooks = incoming.webhooks;
  } else if (existing !== undefined && existing.webhooks.length > 0) {
    mergedWebhooks = existing.webhooks;
  }

  const mergedConnectLink =
    incoming.clientConnectLink || existing?.clientConnectLink || persisted?.clientConnectLink || "";
  const mergedReviewLink =
    incoming.reviewShareLink || existing?.reviewShareLink || persisted?.reviewShareLink || "";
  const mergedLogoColor = existing?.logoColor || persisted?.logoColor || incoming.logoColor;

  return {
    ...incoming,
    clientConnectLink: mergedConnectLink,
    logoColor: mergedLogoColor,
    mediaAssets: [...mergedMedia],
    posts: mergedPosts,
    reviewShareLink: mergedReviewLink,
    webhooks: [...mergedWebhooks],
  };
};

const syncDraftsForWorkspace = (workspace: SampleWorkspace) => ({
  byoXClientIdDraft: workspace.byoXAppClientId ?? "",
  byoXClientSecretDraft: "",
  samlCertificateDraft: workspace.samlSso.certificate ?? "",
  samlDomainDraft: workspace.samlSso.domain,
  samlEntryPointDraft: workspace.samlSso.entryPoint ?? "",
  samlIssuerDraft: workspace.samlSso.issuer ?? "",
  samlMetadataUrlDraft: workspace.samlSso.metadataUrl,
  wsLogoColorDraft: workspace.logoColor,
  wsNameDraft: workspace.name,
  wsSlugDraft: workspace.slug,
  wsTimezoneDraft: workspace.timezone,
  xMonthlyCapDraft: String(Math.round(workspace.xMonthlyCapCents / 100)),
});

const makeSessionHydrateCommand = () =>
  LoadBrowserSessionCommand.make({}).pipe(
    Command.map((bundle) =>
      AppMessage.BrowserSessionHydrated({
        authenticated: bundle.session?.authenticated === true,
        billingEnabled: bundle.billingEnabled,
        email: bundle.session?.user?.email ?? null,
        githubEnabled: bundle.runtimeConfig?.providers.github === true,
        googleEnabled: bundle.runtimeConfig?.providers.google === true,
        name: bundle.session?.user?.name ?? null,
        oauthProviders: bundle.oauthProviders,
        sessions: [...bundle.sessions],
        twoFactorEnabled: bundle.session?.user?.twoFactorEnabled === true,
        userId: bundle.session?.user?.id ?? null,
        workspaces: [...bundle.workspaces],
      }),
    ),
  );

const makeHydrateWorkspaceCmd = (model: AppModel, ws: SampleWorkspace) =>
  HydrateWorkspaceCommand.make({
    billingEnabled: model.serverBillingEnabled ?? ws.planTier !== "selfHosted",
    userEmail: model.snapshot.account.email,
    userId: model.snapshot.account.id ?? "",
    userName: model.snapshot.account.name,
    userTwoFactorEnabled: model.snapshot.account.mfaEnabled,
    workspaceId: ws.id,
    workspaceName: ws.name,
    workspaceSlug: ws.slug,
  }).pipe(Command.map(({ workspace }) => AppMessage.WorkspaceHydratedRemote({ workspace })));

const mapPublicReviewPayload = (token: string, payload: PublicReviewBatchPayload) => ({
  error: null as string | null,
  ok: true,
  posts: payload.posts.map((post) => ({
    id: post.postId,
    platforms: Array.from(new Set((post.targets ?? []).map((t) => t.platform))),
    scheduledAtLabel: post.scheduledAt ?? "Unscheduled",
    text: post.parts?.[0]?.text ?? post.previewText,
    title: (post.parts?.[0]?.text ?? post.previewText).split("\n")[0]?.slice(0, 64) || post.postId,
  })),
  reviewBatchId: payload.reviewBatchId,
  title: payload.title,
  token,
});

const mapPublicConnectPayload = (token: string, payload: PublicConnectLinkPayload) => ({
  allowedAdNetworks: [...payload.allowedAdNetworks],
  allowedPlatforms: [...payload.allowedPlatforms],
  error: null as string | null,
  label: payload.label,
  ok: true,
  token,
});

const isOverlayOrComposerOpen = (model: {
  readonly activeModal: string;
  readonly commandPaletteOpen: boolean;
  readonly route: AppRoute;
}): boolean =>
  model.route._tag === "PublishNew" ||
  model.route._tag === "PublishPost" ||
  model.activeModal !== "none" ||
  model.commandPaletteOpen;

const keyboardSubscriptionFor = (model: {
  readonly activeModal: string;
  readonly commandPaletteOpen: boolean;
  readonly route: AppRoute;
}) => {
  if (isStandaloneRoute(model.route)) {
    return HtmlSubscription.keySequences([
      {
        key: "Escape",
        message: AppMessage.PressedEscape(),
        whileModal: true,
        whileTyping: true,
      },
    ]);
  }

  const inComposer = model.route._tag === "PublishNew" || model.route._tag === "PublishPost";
  const modalOrPaletteOpen = model.activeModal !== "none" || model.commandPaletteOpen;

  if (isOverlayOrComposerOpen(model)) {
    return HtmlSubscription.keySequences([
      {
        key: "k",
        message: AppMessage.ToggledCommandPalette(),
        mod: true,
        whileModal: true,
        whileTyping: true,
      },
      {
        key: "Escape",
        message: AppMessage.PressedEscape(),
        whileModal: true,
        // Never close Composer while typing inside an input/textarea; keep whileTyping for modals/command palette.
        whileTyping: modalOrPaletteOpen || !inComposer,
      },
    ]);
  }

  return HtmlSubscription.keySequences([
    {
      key: "k",
      message: AppMessage.ToggledCommandPalette(),
      mod: true,
      whileModal: true,
      whileTyping: true,
    },
    {
      key: "Escape",
      message: AppMessage.PressedEscape(),
      whileModal: true,
      whileTyping: true,
    },
    { key: "c", message: AppMessage.OpenedNewPost() },
    ...(isFilterableRoute(model.route)
      ? [{ key: "f", message: AppMessage.OpenedFilterShortcut() }]
      : []),
    ...(model.route._tag === "SettingsMembers"
      ? [{ key: "m", message: AppMessage.OpenedModal({ modal: "inviteMember" }) }]
      : []),
    { keys: ["g", "p"], message: AppMessage.NavigatedToSection({ section: "publish" }) },
    { keys: ["g", "m"], message: AppMessage.NavigatedToSection({ section: "media" }) },
    { keys: ["g", "a"], message: AppMessage.NavigatedToSection({ section: "analytics" }) },
    { keys: ["g", "d"], message: AppMessage.NavigatedToSection({ section: "ads" }) },
    { keys: ["g", "s"], message: AppMessage.NavigatedToSection({ section: "settings" }) },
  ]);
};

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
      serverBillingEnabled: null,
      snapshot: syncedSnapshot,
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
      workspaceMenuOpen: false,
      wsLogoColorDraft: activeWorkspace.logoColor,
      wsNameDraft: activeWorkspace.name,
      wsSlugDraft: activeWorkspace.slug,
      wsTimezoneDraft: activeWorkspace.timezone,
      xMonthlyCapDraft: String(Math.round(activeWorkspace.xMonthlyCapCents / 100)),
    };

    if (!demoMode && activeWorkspace.id.length > 0) {
      setActiveBackendWorkspaceId(activeWorkspace.id);
    }

    const startupCommands = [];

    // Hydrate runtime config + session on live non-demo entry routes (skip on zero-login public visitor routes).
    const isPublicVisitorRoute = initialRoute._tag === "Review" || initialRoute._tag === "Connect";
    if (liveBrowser && !demoMode && !isPublicVisitorRoute) {
      startupCommands.push(makeSessionHydrateCommand());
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
          Command.map((res) =>
            res.ok
              ? AppMessage.PublicConnectLoaded(mapPublicConnectPayload(token, res.data))
              : AppMessage.PublicConnectLoaded({
                  allowedAdNetworks: [],
                  allowedPlatforms: [],
                  error: res.error,
                  label: "Client Connect",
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
    AcceptedInvitation: ($) => {
      if ($.model.route._tag !== "Invite") {
        return $.model;
      }

      const inviteSlug = $.model.route.params.slug;
      const targetWorkspaceId = $.model.route.search.workspace ?? inviteSlug;
      const inviteEmail = $.model.route.search.email ?? $.model.snapshot.account.email;
      const userId = $.model.snapshot.account.id ?? "";

      if (!isLiveMutating($.model)) {
        const ws = activeWorkspaceOf($.model.snapshot);

        return $.evolve({ authSubmitting: false }).run(
          AppNavigation.Publish.push({ params: { workspace: ws.slug } }).pipe(Command.asNoop),
        );
      }

      return $.evolve({ authError: null, authSubmitting: true }).run(
        AcceptInvitationCommand.make({
          email: inviteEmail,
          invitationId: inviteSlug,
          userId,
          workspaceId: targetWorkspaceId,
        }).pipe(
          Command.map((res) =>
            AppMessage.InvitationAccepted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              workspaceId: targetWorkspaceId,
            }),
          ),
        ),
      );
    },

    AccountDeletedRemote: ($, { error, ok }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not delete account",
            "danger",
            error ?? "Verify your current password and try again.",
          ),
        });
      }

      const userId = $.model.snapshot.account.id ?? "";
      if (userId.length > 0) {
        clearUserPersistence(userId);
      }
      clearPersistedSessionScope();
      setActiveBackendWorkspaceId("");
      saveOnboardingRole(null);
      captureAppEvent("account_deleted");
      resetPostHogOnSignOut();

      return $.evolve({
        accountDeleted: true,
        activeModal: "none" as const,
        authStatus: "unauthenticated" as const,
        deleteAccountConfirm: "",
        deleteAccountPassword: "",
        modalSubmitting: false,
        nextSeq: seq + 1,
        snapshot: makeEmptyWorkspaceSnapshot(),
        toasts: appendToast($.model.toasts, seq, "Account deleted", "warning"),
      }).run(AppNavigation.Login.replace().pipe(Command.asNoop));
    },

    ApiKeyCreatedRemote: ($, { createdAt, error, id, name, ok, prefix, scopes, secret }) => {
      const seq = $.model.nextSeq;

      if (!ok) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not create API key",
            "danger",
            error ?? "Server rejected the API key request.",
          ),
        });
      }

      return $.evolve({
        activeModal: "tokenReveal" as const,
        apiKeyPreset: "all" as const,
        apiKeyScopes: [...allApiKeyScopes],
        copiedFieldId: null,
        modalSubmitting: false,
        newApiKeyName: "",
        nextSeq: seq + 1,
        revealTokenLabel: `API key (${name})`,
        revealTokenValue: secret,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          apiKeys: [
            {
              createdAt,
              id,
              lastUsedAt: "Never",
              name,
              prefix,
              scopes: [...scopes],
            },
            ...ws.apiKeys.filter((item) => item.id !== id),
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `API key "${name}" created`, "success"),
      });
    },

    ApprovedAdProposal: ($, { proposalId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const target = workspace.changeProposals.find((proposal) => proposal.id === proposalId);

      if (target === undefined || target.status !== "pendingApproval") {
        return $.model;
      }

      const account = workspace.adAccounts.find((item) => item.id === target.adAccountId);
      const seq = $.model.nextSeq;

      if (account === undefined) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Ad account not connected",
            "warning",
            "Connect the target ad account under Accounts before approving Change Sheets.",
          ),
        });
      }

      if (account.status !== "writesApproved") {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Account is read-only",
            "warning",
            "Enable writes under Accounts before approving Change Sheets.",
          ),
        });
      }

      const isNonSpending = target.kind === "pauseCampaign" || target.kind === "addNegativeKeyword";
      const remainingDays = remainingDaysInCurrentUtcMonth();

      if (
        !isNonSpending &&
        exceedsSpendCeiling(
          {
            currency: "USD",
            dailyBudgetCapCents: account.dailyBudgetCapCents,
            monthlySpendCeilingCents: account.monthlySpendCeilingCents,
          },
          target.proposedDailyBudgetCents,
          account.currentMonthSpendCents,
          remainingDays,
        )
      ) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Blocked by hard spend ceiling",
            "warning",
            `${formatUsdCents(target.proposedDailyBudgetCents)}/day exceeds ${account.name} limits.`,
          ),
        });
      }

      captureAppEvent("ad_change_approved", { proposalId });

      if (isLiveMutating($.model)) {
        return $.evolve({ nextSeq: seq + 1 }).run(
          ApproveAdChangeCommand.make({
            adAccountId: account.id,
            proposalId,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? "Change Sheet approved" : null,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          changeProposals: ws.changeProposals.map((proposal) =>
            proposal.id === proposalId
              ? {
                  ...proposal,
                  status: "verified" as const,
                  verificationNote:
                    "Live read-back confirmed via platform Ads API — rollback snapshot captured.",
                }
              : proposal,
          ),
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Change Sheet approved & verified live",
          "success",
        ),
      });
    },

    AttachedMediaToComposer: ($, { assetId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const exists = $.model.composerDraft.mediaIds.includes(assetId);
      const nextMediaIds = exists
        ? $.model.composerDraft.mediaIds
        : [...$.model.composerDraft.mediaIds, assetId];

      return $.evolve({
        composerDraft: { ...$.model.composerDraft, mediaIds: nextMediaIds },
        composerSavedNotice: null,
      }).run(
        AppNavigation.PublishNew.push({ params: { workspace: workspace.slug } }).pipe(
          Command.asNoop,
        ),
      );
    },

    BackedFilterCategory: ($) => $.evolve({ activeFilterCategory: null, filterPopoverQuery: "" }),

    BrowserSessionHydrated: (
      $,
      {
        authenticated,
        billingEnabled,
        email,
        githubEnabled,
        googleEnabled,
        name,
        oauthProviders,
        sessions,
        twoFactorEnabled,
        userId,
        workspaces,
      },
    ) => {
      if ($.model.isDemoMode) {
        return $.evolve({
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          oauthProviders,
          serverBillingEnabled: billingEnabled,
        });
      }

      if (!authenticated || userId === null) {
        clearPersistedSessionScope();
        setActiveBackendWorkspaceId("");
        const emptySnapshot = makeEmptyWorkspaceSnapshot();
        const needsLogin = isLiveBrowserSession() && !isPublicUnauthRoute($.model.route);
        const redirectPath = currentBrowserRelativePath($.model.route);
        const oauthQuery =
          $.model.route._tag === "OAuthConsent"
            ? (globalThis.window?.location?.search?.slice(1) ?? $.model.pendingOAuthQuery)
            : $.model.pendingOAuthQuery;

        const unauthState = $.evolve({
          authStatus: "unauthenticated" as const,
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          oauthProviders,
          pendingOAuthQuery: oauthQuery,
          serverBillingEnabled: billingEnabled,
          snapshot: emptySnapshot,
        });

        if (needsLogin) {
          return unauthState.run(
            AppNavigation.Login.replace({
              search: redirectPath !== "/" ? { redirect: redirectPath } : {},
            }).pipe(Command.asNoop),
          );
        }

        return unauthState;
      }

      const resolvedName = name ?? email ?? "Member";
      const resolvedEmail = email ?? "";
      const nextAvatar = initialsOf(resolvedName);
      const mergedWorkspaces = workspaces.map((incoming) =>
        mergeHydratedWorkspace(
          userId,
          $.model.snapshot.workspaces.find((existing) => existing.id === incoming.id),
          incoming,
        ),
      );
      const routeSlug = workspaceSlugOfRoute($.model.route);
      const savedSlug = readDefaultWorkspaceSlug(undefined, "");
      const matchedWorkspace =
        (routeSlug !== null
          ? mergedWorkspaces.find((ws) => ws.slug === routeSlug || ws.id === routeSlug)
          : undefined) ??
        mergedWorkspaces.find((ws) => ws.slug === savedSlug || ws.id === savedSlug) ??
        mergedWorkspaces[0];

      identifyAppUser(userId, { email: resolvedEmail, name: resolvedName });

      const redirectTarget =
        $.model.route._tag === "Login" || $.model.route._tag === "Signup"
          ? $.model.route.search.redirect
          : undefined;

      if (
        ($.model.route._tag === "Login" || $.model.route._tag === "Signup") &&
        $.model.pendingOAuthQuery.length > 0
      ) {
        return $.evolve({
          acctAvatarDraft: nextAvatar,
          acctEmailDraft: resolvedEmail,
          acctNameDraft: resolvedName,
          authStatus: "authenticated" as const,
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          oauthProviders,
          serverBillingEnabled: billingEnabled,
        }).run(
          ContinueOAuthAuthorizeCommand.make({ oauthQuery: $.model.pendingOAuthQuery }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      if (matchedWorkspace === undefined) {
        savePersistedSessionScope(userId, "");
        const noWsSnapshot: WorkspaceSnapshot = {
          account: {
            ...makeEmptyWorkspaceSnapshot({
              email: resolvedEmail,
              id: userId,
              name: resolvedName,
            }).account,
            mfaEnabled: twoFactorEnabled,
            sessions: [...sessions],
          },
          activeWorkspaceId: "",
          workspaces: [],
        };

        const state = $.evolve({
          acctAvatarDraft: nextAvatar,
          acctDefaultWorkspaceDraft: "",
          acctEmailDraft: resolvedEmail,
          acctNameDraft: resolvedName,
          authStatus: "authenticated" as const,
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          oauthProviders,
          serverBillingEnabled: billingEnabled,
          snapshot: noWsSnapshot,
        });

        if (
          redirectTarget !== undefined &&
          redirectTarget.startsWith("/") &&
          !redirectTarget.startsWith("//") &&
          typeof globalThis.window !== "undefined"
        ) {
          globalThis.window.location.assign(redirectTarget);

          return state;
        }

        if (
          $.model.route._tag !== "OnboardingWelcome" &&
          $.model.route._tag !== "Invite" &&
          $.model.route._tag !== "OAuthConsent" &&
          $.model.route._tag !== "Review" &&
          $.model.route._tag !== "Connect"
        ) {
          const planParam = $.model.route._tag === "Signup" ? $.model.route.search.plan : undefined;

          return state.run(
            AppNavigation.OnboardingWelcome.replace({
              search: planParam !== undefined ? { plan: planParam } : {},
            }).pipe(Command.asNoop),
          );
        }

        return state;
      }

      setActiveBackendWorkspaceId(matchedWorkspace.id);
      savePersistedSessionScope(userId, matchedWorkspace.id);
      saveDefaultWorkspaceSlug(matchedWorkspace.slug);
      groupAppWorkspace(matchedWorkspace.id, {
        name: matchedWorkspace.name,
        planTier: matchedWorkspace.planTier,
      });

      const hydratedSnapshot: WorkspaceSnapshot = {
        account: {
          avatarInitials: nextAvatar,
          defaultWorkspaceSlug: matchedWorkspace.slug,
          email: resolvedEmail,
          githubConnected: false,
          githubHandle: "",
          googleConnected: false,
          googleEmail: "",
          id: userId,
          mfaEnabled: twoFactorEnabled,
          mfaRecoveryRemaining: twoFactorEnabled ? 10 : 0,
          name: resolvedName,
          notifications: $.model.snapshot.account.notifications,
          sessions: [...sessions],
        },
        activeWorkspaceId: matchedWorkspace.id,
        workspaces: [...mergedWorkspaces],
      };

      const currentRoute = $.model.route;
      const hydratedComposerDraft =
        currentRoute._tag === "PublishPost"
          ? (() => {
              const foundPost = matchedWorkspace.posts.find(
                (item) => item.id === currentRoute.params.postId,
              );

              return foundPost !== undefined
                ? postToDraft(foundPost)
                : makeDefaultComposerDraft(matchedWorkspace.connections);
            })()
          : makeDefaultComposerDraft(matchedWorkspace.connections);

      const nextState = $.evolve({
        acctAvatarDraft: nextAvatar,
        acctDefaultWorkspaceDraft: matchedWorkspace.slug,
        acctEmailDraft: resolvedEmail,
        acctNameDraft: resolvedName,
        authStatus: "authenticated" as const,
        composerDraft: hydratedComposerDraft,
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        serverBillingEnabled: billingEnabled,
        snapshot: hydratedSnapshot,
        ...syncDraftsForWorkspace(matchedWorkspace),
      });

      if (
        redirectTarget !== undefined &&
        redirectTarget.startsWith("/") &&
        !redirectTarget.startsWith("//") &&
        typeof globalThis.window !== "undefined"
      ) {
        globalThis.window.location.assign(redirectTarget);

        return nextState;
      }

      if (
        $.model.route._tag === "Index" ||
        $.model.route._tag === "WorkspaceIndex" ||
        $.model.route._tag === "Login" ||
        $.model.route._tag === "Signup"
      ) {
        return nextState.run(
          AppNavigation.Publish.replace({
            params: { workspace: matchedWorkspace.slug },
          }).pipe(Command.asNoop),
        );
      }

      return nextState;
    },

    ByoXAppUpdatedRemote: ($, { clientId, configured, error, ok }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "BYO X App update failed",
            "danger",
            error ?? "Could not update BYO X App credentials.",
          ),
        });
      }

      return $.evolve({
        byoXClientIdDraft: clientId ?? "",
        byoXClientSecretDraft: "",
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          byoXAppClientId: clientId,
          byoXAppConfigured: configured,
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          configured ? "BYO X App credentials saved" : "BYO X App credentials removed",
          "success",
        ),
      });
    },

    CancelledSubscription: ($) => {
      captureAppEvent("subscription_cancelled");
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        activeModal: "none" as const,
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          billingCancelled: true,
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Subscription set to cancel at period end",
          "info",
        ),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          CancelSubscriptionCommand.make({
            cancelImmediately: false,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    CancelledTwoFactor: ($) =>
      $.evolve({
        authError: null,
        authTwoFactorCode: "",
        authTwoFactorRequired: false,
        authTwoFactorUseBackup: false,
      }),

    ChangedAccountAvatarDraft: ($, { initials }) =>
      $.evolve({ acctAvatarDraft: initials, identityMediaMenuOpen: false }),

    ChangedAccountDefaultWorkspaceDraft: ($, { slug }) =>
      $.evolve({ acctDefaultWorkspaceDraft: slug }),

    ChangedAccountEmailDraft: ($, { email }) => $.evolve({ acctEmailDraft: email }),

    ChangedAccountMfaPasswordDraft: ($, { value }) => $.evolve({ acctMfaPasswordDraft: value }),

    ChangedAccountNameDraft: ($, { name }) => $.evolve({ acctNameDraft: name }),

    ChangedAdAccountDailyCap: ($, { accountId, dollars }) =>
      $.evolve({
        adDailyCapDrafts: { ...$.model.adDailyCapDrafts, [accountId]: dollars },
      }),

    ChangedAdAccountMonthlyCeiling: ($, { accountId, dollars }) =>
      $.evolve({
        adMonthlyCeilingDrafts: { ...$.model.adMonthlyCeilingDrafts, [accountId]: dollars },
      }),

    ChangedAdsMetric: ($, { metric }) => $.evolve({ adsMetric: metric, hoveredChartIndex: null }),

    ChangedAdsTab: ($, { tab }) => $.evolve({ adsTab: tab }),

    ChangedAnalyticsMetric: ($, { metric }) =>
      $.evolve({ analyticsMetric: metric, hoveredChartIndex: null }),

    ChangedAnalyticsOriginFilter: ($, { filter }) => $.evolve({ analyticsOriginFilter: filter }),

    ChangedAuditCategory: ($, { category }) =>
      $.evolve({
        activeFilterCategory: null,
        auditCategory: category,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ChangedAuditSearch: ($, { query }) => $.evolve({ auditSearch: query }),

    ChangedAuditSort: ($, { sort }) => $.evolve({ auditSort: sort }),

    ChangedAuthEmail: ($, { value }) => $.evolve({ authEmail: value, authError: null }),

    ChangedAuthName: ($, { value }) => $.evolve({ authName: value, authError: null }),

    ChangedAuthPassword: ($, { value }) => $.evolve({ authPassword: value, authError: null }),

    ChangedAuthSamlDomain: ($, { value }) => $.evolve({ authSamlDomain: value, authError: null }),

    ChangedAuthTwoFactorCode: ($, { value }) =>
      $.evolve({ authError: null, authTwoFactorCode: value }),

    ChangedBlueskyAppPassword: ($, { value }) => $.evolve({ blueskyAppPassword: value }),

    ChangedBlueskyIdentifier: ($, { value }) => $.evolve({ blueskyIdentifier: value }),

    ChangedByoXClientId: ($, { value }) => $.evolve({ byoXClientIdDraft: value }),

    ChangedByoXClientSecret: ($, { value }) => $.evolve({ byoXClientSecretDraft: value }),

    ChangedCalendarRange: ($, { range }) =>
      $.evolve({ calendarPeriodOffset: 0, calendarRange: range }),

    ChangedChartRange: ($, { range }) => $.evolve({ chartRange: range, hoveredChartIndex: null }),

    ChangedCommandQuery: ($, { query }) => $.evolve({ commandQuery: query }),

    ChangedComposerDay: ($, { day }) =>
      $.evolve({
        composerDraft: {
          ...$.model.composerDraft,
          dayOfWeek: day,
          scheduledAtLabel: scheduledLabelForDayOfWeek(day, $.model.composerDraft.scheduledAtLabel),
        },
        composerSavedNotice: null,
      }),

    ChangedComposerFirstComment: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, firstComment: value },
        composerSavedNotice: null,
      }),

    ChangedComposerInstagramFormat: ($, { format }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, instagramFormat: format },
        composerSavedNotice: null,
      }),

    ChangedComposerScheduledAt: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, scheduledAtLabel: value },
        composerSavedNotice: null,
      }),

    ChangedComposerText: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, text: value },
        composerSavedNotice: null,
      }),

    ChangedComposerThreadFollowUp: ($, { value }) =>
      $.evolve({
        composerDraft: {
          ...$.model.composerDraft,
          threadFollowUp: value,
          xThreadFollowUpOverride: null,
        },
        composerSavedNotice: null,
      }),

    ChangedComposerTiktokMode: ($, { mode }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, tiktokMode: mode },
        composerSavedNotice: null,
      }),

    ChangedComposerTitle: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, title: value },
        composerSavedNotice: null,
      }),

    ChangedComposerXOverride: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, xOverrideText: value },
        composerSavedNotice: null,
      }),

    ChangedConnectionsHealthFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        connectionsHealthFilter: filter,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ChangedConnectionsPlatformFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        connectionsPlatformFilter: filter,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ChangedConnectionsSearch: ($, { query }) => $.evolve({ connectionsSearch: query }),

    ChangedConnectionsSort: ($, { sort }) => $.evolve({ connectionsSort: sort }),

    ChangedDeleteAccountConfirm: ($, { value }) => $.evolve({ deleteAccountConfirm: value }),

    ChangedDeleteAccountPassword: ($, { value }) => $.evolve({ deleteAccountPassword: value }),

    ChangedDeleteWorkspacePhrase: ($, { value }) => $.evolve({ deleteWorkspacePhrase: value }),

    ChangedDeleteWorkspaceSlug: ($, { value }) => $.evolve({ deleteWorkspaceSlugConfirm: value }),

    ChangedDevLogKindFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        devLogKindFilter: filter,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ChangedDevLogSearch: ($, { query }) => $.evolve({ devLogSearch: query }),

    ChangedDevLogSort: ($, { sort }) => $.evolve({ devLogSort: sort }),

    ChangedDevLogStatusFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        devLogStatusFilter: filter,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ChangedFilterPopoverQuery: ($, { query }) => $.evolve({ filterPopoverQuery: query }),

    ChangedInviteEmail: ($, { email }) => $.evolve({ inviteEmail: email }),

    ChangedInviteRole: ($, { role }) => $.evolve({ inviteRole: role }),

    ChangedMcpClientTab: ($, { client }) => $.evolve({ copiedFieldId: null, mcpClientTab: client }),

    ChangedMediaFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        mediaFilter: filter,
        openFilterBarMenu: null,
      }),

    ChangedMediaLayout: ($, { layout }) => $.evolve({ mediaLayout: layout }),

    ChangedMediaSearch: ($, { query }) => $.evolve({ mediaSearch: query }),

    ChangedMediaSort: ($, { sort }) => $.evolve({ mediaSort: sort }),

    ChangedMembersRoleFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        membersRoleFilter: filter,
        openFilterBarMenu: null,
      }),

    ChangedMembersSearch: ($, { query }) => $.evolve({ membersSearch: query }),

    ChangedMembersSort: ($, { sort }) => $.evolve({ membersSort: sort }),

    ChangedMembersTab: ($, { tab }) => $.evolve({ membersTab: tab, openRowMenuId: null }),

    ChangedNewApiKeyName: ($, { name }) => $.evolve({ newApiKeyName: name }),

    ChangedNewOAuthAppName: ($, { name }) => $.evolve({ newOAuthAppName: name }),

    ChangedNewOAuthRedirectUri: ($, { uri }) => $.evolve({ newOAuthRedirectUri: uri }),

    ChangedNewWebhookUrl: ($, { url }) => $.evolve({ newWebhookUrl: url }),

    ChangedNewWorkspaceName: ($, { name }) =>
      $.evolve({
        newWorkspaceName: name,
        newWorkspaceSlug: sanitizeSlug(name),
      }),

    ChangedNewWorkspaceSlug: ($, { slug }) => $.evolve({ newWorkspaceSlug: sanitizeSlug(slug) }),

    ChangedOnboardingWorkspaceName: ($, { name }) => $.evolve({ onboardingWorkspaceName: name }),

    ChangedPlanTier: ($, { tier }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        if (tier === "pro" || tier === "agency" || tier === "scale") {
          return $.evolve({ nextSeq: seq + 1 }).run(
            StartBillingCheckoutCommand.make({
              tier,
              workspaceId: workspace.id,
              workspaceSlug: workspace.slug,
            }).pipe(
              Command.map((res) =>
                AppMessage.RemoteActionCompleted({
                  error: res.ok ? null : res.error,
                  ok: res.ok,
                  successMessage: res.ok ? "Redirecting to Stripe Checkout…" : null,
                }),
              ),
            ),
          );
        }

        if (tier === "free") {
          return $.evolve({ nextSeq: seq + 1 }).run(
            CancelSubscriptionCommand.make({
              cancelImmediately: false,
              workspaceId: workspace.id,
            }).pipe(
              Command.map((res) =>
                AppMessage.RemoteActionCompleted({
                  error: res.ok ? null : res.error,
                  ok: res.ok,
                  successMessage: res.ok ? "Subscription set to cancel at period end" : null,
                }),
              ),
            ),
          );
        }
      }

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          billingCancelled: false,
          planTier: tier,
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Switched plan to ${tier.charAt(0).toUpperCase()}${tier.slice(1)}`,
          "success",
        ),
      });
    },

    ChangedPreviewPlatform: ($, { platform }) => $.evolve({ composerPreviewPlatform: platform }),

    ChangedPublishDensity: ($, { density }) => {
      if ($.model.publishViewMode !== "list") {
        const workspace = activeWorkspaceOf($.model.snapshot);

        return $.evolve({ publishDensity: density, publishViewMode: "list" as const }).run(
          AppNavigation.Publish.replace({
            params: { workspace: workspace.slug },
            search: { view: "list" },
          }).pipe(Command.asNoop),
        );
      }

      return $.evolve({ publishDensity: density });
    },

    ChangedPublishPlatformFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
        publishPlatformFilter: filter,
      }),

    ChangedPublishSearchQuery: ($, { query }) => $.evolve({ publishSearchQuery: query }),

    ChangedPublishSort: ($, { sort }) => $.evolve({ publishSort: sort }),

    ChangedPublishStatusFilter: ($, { filter }) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
        publishStatusFilter: filter,
      }),

    ChangedPublishViewMode: ($, { view }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({ openFilterBarMenu: null, openRowMenuId: null, publishViewMode: view }).run(
        AppNavigation.Publish.replace({
          params: { workspace: workspace.slug },
          search: { view },
        }).pipe(Command.asNoop),
      );
    },

    ChangedReviewComment: ($, { comment, postId }) =>
      $.evolve({
        reviewCommentDrafts: { ...$.model.reviewCommentDrafts, [postId]: comment },
      }),

    ChangedReviewerName: ($, { name }) => $.evolve({ reviewerName: name }),

    ChangedRoute: ($, { route }) => {
      captureAppPageview(AppRoute.printPath(route));
      const liveBrowser = isLiveBrowserSession();
      const enteringDemo = isDemoRoute(route);

      if (route._tag === "WorkspaceIndex") {
        return $.evolve({ route }).run(
          AppNavigation.Publish.replace({
            params: { workspace: route.params.workspace },
          }).pipe(Command.asNoop),
        );
      }

      if (route._tag === "Index") {
        if (liveBrowser) {
          if ($.model.authStatus === "unauthenticated") {
            return $.evolve({ route }).run(AppNavigation.Login.replace().pipe(Command.asNoop));
          }

          const firstWs = $.model.snapshot.workspaces[0];
          if ($.model.authStatus === "authenticated") {
            if (firstWs === undefined) {
              return $.evolve({ route }).run(
                AppNavigation.OnboardingWelcome.replace().pipe(Command.asNoop),
              );
            }

            return $.evolve({ route }).run(
              AppNavigation.Publish.replace({ params: { workspace: firstWs.slug } }).pipe(
                Command.asNoop,
              ),
            );
          }

          return $.evolve({ route });
        }

        if ($.model.onboardingRole === null) {
          return $.evolve({ route }).run(
            AppNavigation.OnboardingWelcome.replace().pipe(Command.asNoop),
          );
        }

        const targetSlug = $.model.snapshot.account.defaultWorkspaceSlug || "northstar";

        return $.evolve({ route }).run(
          AppNavigation.Publish.replace({ params: { workspace: targetSlug } }).pipe(Command.asNoop),
        );
      }

      // Leaving or entering `/demo` cleanly swaps sandbox vs production snapshot!
      let baseSnapshot = $.model.snapshot;
      let nextIsDemo = $.model.isDemoMode;
      let shouldReloadSession = false;

      if (enteringDemo && !$.model.isDemoMode) {
        baseSnapshot = makeDemoWorkspaceSnapshot();
        nextIsDemo = true;
      } else if (!enteringDemo && $.model.isDemoMode) {
        baseSnapshot = liveBrowser ? makeEmptyWorkspaceSnapshot() : makeInitialWorkspaceSnapshot();
        nextIsDemo = false;
        shouldReloadSession = liveBrowser;
      }

      // Guard unauthenticated live navigation to protected production routes
      if (
        liveBrowser &&
        !nextIsDemo &&
        $.model.authStatus === "unauthenticated" &&
        !isPublicUnauthRoute(route)
      ) {
        const redirectPath = currentBrowserRelativePath(route);

        return $.evolve({ isDemoMode: false, route }).run(
          AppNavigation.Login.replace({
            search: redirectPath !== "/" ? { redirect: redirectPath } : {},
          }).pipe(Command.asNoop),
        );
      }

      const nextSnapshot = syncSnapshotWorkspace(baseSnapshot, route);
      const workspace = activeWorkspaceOf(nextSnapshot);
      const { account } = nextSnapshot;
      const matchedPost =
        route._tag === "PublishPost"
          ? workspace.posts.find((post) => post.id === route.params.postId)
          : undefined;
      const nextPublishView =
        route._tag === "Publish" && route.search.view !== undefined
          ? route.search.view
          : $.model.publishViewMode;

      const commands = [];
      if (shouldReloadSession) {
        commands.push(makeSessionHydrateCommand());
      }

      if (liveBrowser && !nextIsDemo && route._tag === "Review") {
        const token = route.params.token;
        commands.push(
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

      if (liveBrowser && !nextIsDemo && route._tag === "Connect") {
        const token = route.params.token;
        commands.push(
          LoadPublicConnectCommand.make({ token }).pipe(
            Command.map((res) =>
              res.ok
                ? AppMessage.PublicConnectLoaded(mapPublicConnectPayload(token, res.data))
                : AppMessage.PublicConnectLoaded({
                    allowedAdNetworks: [],
                    allowedPlatforms: [],
                    error: res.error,
                    label: "Client Connect",
                    ok: false,
                    token,
                  }),
            ),
          ),
        );
      }

      const nextState = $.evolve({
        acctAvatarDraft: account.avatarInitials,
        acctDefaultWorkspaceDraft: account.defaultWorkspaceSlug,
        acctEmailDraft: account.email,
        acctNameDraft: account.name,
        activeFilterCategory: null,
        activeModal: "none" as const,
        ...(shouldReloadSession ? { authStatus: "checking" as const } : {}),
        commandPaletteOpen: false,
        commandQuery: "",
        ...(matchedPost !== undefined
          ? {
              composerDraft: postToDraft(matchedPost),
              composerPreviewPlatform: matchedPost.platforms[0] ?? null,
              composerSavedNotice: null,
            }
          : {}),
        copiedFieldId: null,
        filterPopoverQuery: "",
        hoveredChartIndex: null,
        identityMediaMenuOpen: false,
        isDemoMode: nextIsDemo,
        mobileMenuOpen: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        ...(liveBrowser && route._tag === "Review"
          ? {
              publicReview: {
                decisions: [],
                error: null,
                loading: true,
                posts: [],
                reviewBatchId: "",
                title: "Post Review",
                token: route.params.token,
              },
            }
          : {}),
        ...(liveBrowser && route._tag === "Connect"
          ? {
              publicConnect: {
                allowedAdNetworks: [],
                allowedPlatforms: [],
                connectedAdNetworks: [],
                connectedPlatforms: [],
                error: null,
                label: "Client Connect",
                loading: true,
                token: route.params.token,
              },
            }
          : {}),
        publishViewMode: nextPublishView,
        route,
        snapshot: nextSnapshot,
        userMenuOpen: false,
        workspaceMenuOpen: false,
        ...syncDraftsForWorkspace(workspace),
      });

      return commands.length > 0 ? nextState.run(...commands) : nextState;
    },

    ChangedSamlCertificateDraft: ($, { value }) => $.evolve({ samlCertificateDraft: value }),

    ChangedSamlDomainDraft: ($, { value }) => $.evolve({ samlDomainDraft: value }),

    ChangedSamlEntryPointDraft: ($, { value }) => $.evolve({ samlEntryPointDraft: value }),

    ChangedSamlIssuerDraft: ($, { value }) => $.evolve({ samlIssuerDraft: value }),

    ChangedSamlMetadataUrlDraft: ($, { url }) => $.evolve({ samlMetadataUrlDraft: url }),

    ChangedSystemTheme: ($, { dark }) => {
      syncDocumentThemeClass($.model.theme, dark);

      return $.evolve({ systemDark: dark });
    },

    ChangedTheme: ($, { theme }) => {
      saveThemePreference(theme);
      syncDocumentThemeClass(theme, $.model.systemDark);
      const seq = $.model.nextSeq;

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        nextSeq: seq + 1,
        theme,
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Theme set to ${theme.charAt(0).toUpperCase()}${theme.slice(1)}`,
          "info",
        ),
      });
    },

    ChangedTwoFactorSetupCode: ($, { value }) =>
      $.evolve({ twoFactorSetupCode: value, twoFactorSetupError: null }),

    ChangedUploadAltText: ($, { value }) => $.evolve({ uploadAltText: value }),

    ChangedUploadFilename: ($, { value }) => $.evolve({ uploadFilename: value }),

    ChangedUploadMediaType: ($, { contentType }) => $.evolve({ uploadMediaType: contentType }),

    ChangedWorkspaceLogoColorDraft: ($, { color }) =>
      $.evolve({ identityMediaMenuOpen: false, wsLogoColorDraft: color }),

    ChangedWorkspaceNameDraft: ($, { name }) => $.evolve({ wsNameDraft: name }),

    ChangedWorkspaceSlugDraft: ($, { slug }) => $.evolve({ wsSlugDraft: slug }),

    ChangedWorkspaceTimezoneDraft: ($, { timezone }) => $.evolve({ wsTimezoneDraft: timezone }),

    ChangedXBillingMode: ($, { mode }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          xBillingMode: mode,
        })),
        toasts: appendToast($.model.toasts, seq, "X API billing mode updated", "success"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          ConfigureXGuardrailCommand.make({
            mode,
            monthlyCapCents: workspace.xMonthlyCapCents,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    ChangedXMonthlyCapDollars: ($, { dollars }) => {
      const trimmed = dollars.trim();
      const parsed = trimmed.length > 0 ? Number(trimmed) : 0;
      const cents = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : 0;

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          xMonthlyCapCents: cents,
        })),
        xMonthlyCapDraft: dollars,
      });
    },

    ClearedAuditFilters: ($) =>
      $.evolve({
        activeFilterCategory: null,
        auditCategory: "all" as const,
        auditSearch: "",
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ClearedConnectionsFilters: ($) =>
      $.evolve({
        activeFilterCategory: null,
        connectionsHealthFilter: "all" as const,
        connectionsPlatformFilter: "all" as const,
        connectionsSearch: "",
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ClearedDevLogFilters: ($) =>
      $.evolve({
        activeFilterCategory: null,
        devLogKindFilter: "all" as const,
        devLogSearch: "",
        devLogStatusFilter: "all" as const,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
      }),

    ClearedMediaFilters: ($) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        mediaFilter: "all" as const,
        mediaSearch: "",
        openFilterBarMenu: null,
      }),

    ClearedMembersFilters: ($) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        membersRoleFilter: "all" as const,
        membersSearch: "",
        openFilterBarMenu: null,
      }),

    ClearedPublishFilters: ($) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        openFilterBarMenu: null,
        publishPlatformFilter: "all" as const,
        publishSearchQuery: "",
        publishStatusFilter: "all" as const,
      }),

    ClientConnectLinkCreated: ($, { connectUrl, error, ok }) => {
      const seq = $.model.nextSeq;
      if (!ok || connectUrl.length === 0) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not create client connect link",
            "danger",
            error ?? "Server rejected client connect link request.",
          ),
        });
      }

      copyTextSafely(connectUrl);
      const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        clientConnectLink: connectUrl,
      }));
      const activeWs = activeWorkspaceOf(nextSnap);
      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWs);
      }

      return $.evolve({
        copiedFieldId: "client-connect-link",
        modalSubmitting: false,
        nextSeq: seq + 1,
        snapshot: nextSnap,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Client connect link generated & copied",
          "success",
          connectUrl,
        ),
      });
    },

    ClosedComposer: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({ composerSavedNotice: null }).run(
        AppNavigation.Publish.push({
          params: { workspace: workspace.slug },
          search: { view: $.model.publishViewMode },
        }).pipe(Command.asNoop),
      );
    },

    ClosedModal: ($) =>
      $.evolve({
        ...modalClosePatch,
        blueskyAppPassword: "",
        deleteAccountPassword: "",
        modalSubmitting: false,
        pendingMfaBackupCodes: [],
        pendingMfaTotpUri: "",
        twoFactorSetupCode: "",
        twoFactorSetupError: null,
      }),

    ClosedOverlays: ($) => {
      if ($.model.activeModal !== "none") {
        return $.evolve({ ...modalClosePatch, modalSubmitting: false });
      }

      if (
        $.model.commandPaletteOpen ||
        $.model.identityMediaMenuOpen ||
        $.model.openFilterBarMenu !== null ||
        $.model.openRowMenuId !== null ||
        $.model.userMenuOpen ||
        $.model.workspaceMenuOpen ||
        $.model.welcomeHelpOpen
      ) {
        return $.evolve(overlayClosePatch);
      }

      const inComposer =
        $.model.route._tag === "PublishNew" || $.model.route._tag === "PublishPost";

      if (inComposer) {
        const workspace = activeWorkspaceOf($.model.snapshot);

        return $.evolve({ composerSavedNotice: null }).run(
          AppNavigation.Publish.push({
            params: { workspace: workspace.slug },
            search: { view: $.model.publishViewMode },
          }).pipe(Command.asNoop),
        );
      }

      if (isSettingsRoute($.model.route)) {
        const workspace = activeWorkspaceOf($.model.snapshot);

        return $.model.mobileMenuOpen
          ? $.evolve({ mobileMenuOpen: false })
          : $.evolve({ mobileMenuOpen: false }).run(
              AppNavigation.Publish.push({
                params: { workspace: workspace.slug },
                search: { view: $.model.publishViewMode },
              }).pipe(Command.asNoop),
            );
      }

      return $.model;
    },

    CommittedXMonthlyCap: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const trimmed = $.model.xMonthlyCapDraft.trim();
      const parsed = trimmed.length > 0 ? Number(trimmed) : 0;
      const cents = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : 0;
      const seq = $.model.nextSeq;

      if (!isLiveMutating($.model)) {
        return $.evolve({
          nextSeq: seq + 1,
          snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
            ...ws,
            xMonthlyCapCents: cents,
          })),
          toasts: appendToast(
            $.model.toasts,
            seq,
            `Monthly X cap updated to ${formatUsdCents(cents)}`,
            "success",
          ),
        });
      }

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          xMonthlyCapCents: cents,
        })),
      }).run(
        ConfigureXGuardrailCommand.make({
          mode: workspace.xBillingMode,
          monthlyCapCents: cents,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? `Monthly X cap saved (${formatUsdCents(cents)})` : null,
            }),
          ),
        ),
      );
    },

    ConfirmedTwoFactorSetup: ($) => {
      const code = $.model.twoFactorSetupCode.trim();
      if (code.length < 6 || $.model.modalSubmitting) {
        return $.model;
      }

      return $.evolve({ modalSubmitting: true, twoFactorSetupError: null }).run(
        ConfirmTwoFactorSetupCommand.make({ code }).pipe(
          Command.map((res) =>
            AppMessage.RemoteMfaVerifiedCompleted({
              error: res.error,
              ok: res.ok,
            }),
          ),
        ),
      );
    },

    ConnectedClientAdNetwork: ($, { network }) => {
      if (isLiveMutating($.model) && $.model.route._tag === "Connect") {
        return $.evolve({}).run(
          StartPublicConnectAdCommand.make({
            network,
            token: $.model.route.params.token,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? `Redirecting to ${network} Ads OAuth…` : null,
              }),
            ),
          ),
        );
      }

      return $.model;
    },

    ConnectedClientPlatform: ($, { platform }) => {
      captureAppEvent("connection_connected", { platform });
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        if ($.model.route._tag === "Connect") {
          return $.evolve({ nextSeq: seq + 1 }).run(
            StartPublicConnectSocialCommand.make({
              platform,
              token: $.model.route.params.token,
            }).pipe(
              Command.map((res) =>
                AppMessage.RemoteActionCompleted({
                  error: res.ok ? null : res.error,
                  ok: res.ok,
                  successMessage: res.ok ? `Redirecting to ${platform} OAuth…` : null,
                }),
              ),
            ),
          );
        }

        // If Bluesky OAuth isn't configured on server, let the user use the inline App Password form.
        if (
          platform === "bluesky" &&
          $.model.oauthProviders?.social.bluesky.mode === "app_password"
        ) {
          return $.evolve({
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              "Use the Bluesky App Password form below to connect",
              "info",
            ),
          });
        }

        return $.evolve({ activeModal: "none" as const, nextSeq: seq + 1 }).run(
          StartSocialOAuthCommand.make({
            platform,
            returnTo: appUrl(`/${workspace.slug}/settings/connections?connected=${platform}`),
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? `Redirecting to ${platform} OAuth…` : null,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        activeModal: "none" as const,
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => {
          const existing = ws.connections.find((connection) => connection.platform === platform);

          if (existing !== undefined) {
            return {
              ...ws,
              connections: ws.connections.map((connection) =>
                connection.platform === platform
                  ? { ...connection, expiresInDays: null, health: "connected" as const }
                  : connection,
              ),
            };
          }

          return {
            ...ws,
            connections: [
              ...ws.connections,
              {
                expiresInDays: null,
                handle: `@${ws.slug}_${platform}`,
                health: "connected" as const,
                id: `conn_${platform}_${String(seq)}`,
                name: `${ws.name} (${platform})`,
                platform,
                xAnalyticsOptIn: false,
              },
            ],
          };
        }),
        toasts: appendToast($.model.toasts, seq, `Connected ${platform} via OAuth`, "success"),
      });
    },

    CopiedValue: ($, { fieldId, label, value }) => {
      copyTextSafely(value);

      if (fieldId === "mcp-snippet" || fieldId === "onboarding-mcp-snippet") {
        captureAppEvent("mcp_snippet_copied");
      }

      const seq = $.model.nextSeq;

      return $.evolve({
        copiedFieldId: fieldId,
        nextSeq: seq + 1,
        openRowMenuId: null,
        toasts: appendToast($.model.toasts, seq, `${label} copied to clipboard`, "success"),
      });
    },

    CreatedApiKey: ($) => {
      const name = $.model.newApiKeyName.trim();

      if (name.length < 2 || $.model.apiKeyScopes.length === 0 || $.model.modalSubmitting) {
        return $.model;
      }

      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const scopes = [...$.model.apiKeyScopes];

      // In live browser mode, NEVER fabricate a fake API key secret before HTTP 2xx!
      if (isLiveMutating($.model)) {
        return $.evolve({ modalSubmitting: true }).run(
          CreateApiKeyCommand.make({
            name,
            scopes,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              res.ok && res.apiKey !== null
                ? AppMessage.ApiKeyCreatedRemote({
                    createdAt: res.apiKey.createdAtIso,
                    error: null,
                    id: res.apiKey.id,
                    name: res.apiKey.name,
                    ok: true,
                    prefix: res.apiKey.prefix,
                    scopes: [...res.apiKey.scopes],
                    secret: res.secret,
                  })
                : AppMessage.ApiKeyCreatedRemote({
                    createdAt: "",
                    error: res.error,
                    id: "",
                    name,
                    ok: false,
                    prefix: "",
                    scopes: [],
                    secret: "",
                  }),
            ),
          ),
        );
      }

      const prefix = `peal_demo_${String(seq)}a`;
      const fullSecret = `${prefix}7f4c92d8e1b04a6c`;

      return $.evolve({
        activeModal: "tokenReveal" as const,
        apiKeyPreset: "all" as const,
        apiKeyScopes: [...allApiKeyScopes],
        copiedFieldId: null,
        newApiKeyName: "",
        nextSeq: seq + 1,
        revealTokenLabel: "API key",
        revealTokenValue: fullSecret,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          apiKeys: [
            {
              createdAt: "Just now",
              id: `key_custom_${String(seq)}`,
              lastUsedAt: "Never",
              name,
              prefix,
              scopes,
            },
            ...ws.apiKeys,
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `API key "${name}" created`, "success"),
      });
    },

    CreatedBoostProposal: ($, { postId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const post = workspace.posts.find((item) => item.id === postId);

      if (post === undefined) {
        return $.evolve({ boostPostId: null });
      }

      const seq = $.model.nextSeq;
      const metaAccount = workspace.adAccounts.find(
        (item) => item.network === "meta" && item.status !== "disconnected",
      );

      if (metaAccount === undefined) {
        return $.evolve({
          adsTab: "accounts" as const,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Connect a Meta Ads account first",
            "warning",
            "Boosting requires a connected Meta Ads account under Accounts.",
          ),
        });
      }

      captureAppEvent("ad_change_proposed", { kind: "boostPost" });

      if (isLiveMutating($.model)) {
        return $.evolve({ adsTab: "queue" as const, boostPostId: null, nextSeq: seq + 1 }).run(
          ProposeAdChangeCommand.make({
            adAccountId: metaAccount.id,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 5000,
            field: "boostDailyBudgetUsd",
            kind: "boostOrganicPost",
            linkedPostId: post.id,
            network: "meta",
            proposedDailyBudgetCents: 5000,
            proposedValue: "$50/day · 5 days",
            rationale: `Boost organic post "${post.title}" for 5 days at $50/day ($250 cap) within workspace Meta Ads spend ceilings.`,
            targetRef: `adset_boost_${post.id}`,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? "Boost Change Sheet proposed" : null,
              }),
            ),
          ),
        );
      }

      const proposal: SampleChangeProposal = {
        adAccountId: metaAccount.id,
        campaignId: null,
        currentValue: "$0/day",
        estimatedDailySpendDeltaCents: 5000,
        field: "boostDailyBudgetUsd",
        id: `prop_boost_${String(seq)}`,
        kind: "boostOrganicPost",
        linkedPostId: post.id,
        network: "meta",
        proposedByKind: "member",
        proposedByLabel: `${$.model.snapshot.account.name} (Owner)`,
        proposedDailyBudgetCents: 5000,
        proposedValue: "$50/day · 5 days",
        rationale: `Boost organic post "${post.title}" for 5 days at $50/day ($250 cap) within workspace Meta Ads spend ceilings.`,
        status: "pendingApproval",
        targetRef: `adset_boost_${post.id}`,
        verificationNote: null,
      };

      return $.evolve({
        adsTab: "queue" as const,
        boostPostId: null,
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          changeProposals: [proposal, ...ws.changeProposals],
        })),
        toasts: appendToast($.model.toasts, seq, "Boost Change Sheet proposed", "info"),
      });
    },

    CreatedMediaAsset: ($) => {
      const filename = $.model.uploadFilename.trim();

      if (filename.length === 0 || $.model.modalSubmitting) {
        return $.model;
      }

      const workspace = activeWorkspaceOf($.model.snapshot);
      if (isLiveMutating($.model)) {
        const input =
          typeof globalThis.document !== "undefined"
            ? globalThis.document.getElementById("modal-upload-file")
            : null;
        const hasRealFile = input instanceof HTMLInputElement && (input.files?.length ?? 0) > 0;

        if (hasRealFile) {
          const altText = $.model.uploadAltText.trim();

          return $.evolve({ modalSubmitting: true }).run(
            PickAndUploadMediaFileCommand.make({
              altText,
              workspaceId: workspace.id,
            }).pipe(
              Command.map((res) => {
                if (res === null) {
                  return AppMessage.MediaFileUploadFailed({
                    error: "Select a file to upload.",
                    filename,
                  });
                }

                if (res.error !== null) {
                  return AppMessage.MediaFileUploadFailed({
                    error: res.error,
                    filename: res.filename,
                  });
                }

                return AppMessage.MediaFileUploaded({
                  altText: res.altText,
                  byteSize: res.byteSize,
                  filename: res.filename,
                  mediaAssetId: res.mediaAssetId,
                  mimeType: res.mimeType,
                  publicUrl: res.publicUrl,
                });
              }),
            ),
          );
        }

        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Select a media file first",
            "warning",
            "Choose a real image, video, or PDF file to upload.",
          ),
        });
      }

      const seq = $.model.nextSeq;
      const contentType = $.model.uploadMediaType;
      const isVideo = contentType === "video/mp4" || contentType === "video/quicktime";

      return $.evolve({
        activeModal: "none" as const,
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          mediaAssets: [
            {
              altText: $.model.uploadAltText.trim() || filename,
              byteSize: isVideo ? 18_400_000 : 2_150_000,
              contentType,
              dimensions: dimensionsForMediaType(contentType),
              durationLabel: isVideo ? "0:30" : null,
              filename,
              id: `med_upload_${String(seq)}`,
              zeroRecompression: true,
            },
            ...ws.mediaAssets,
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `Uploaded ${filename}`, "success"),
        uploadAltText: "",
        uploadFilename: "",
      });
    },

    CreatedOAuthApp: ($) => {
      const name = $.model.newOAuthAppName.trim();
      const redirectUri = $.model.newOAuthRedirectUri.trim();

      if (name.length < 2 || redirectUri.length === 0 || $.model.modalSubmitting) {
        return $.model;
      }

      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const scopes = ["workspace:read", "workspace:write"];

      // In live browser mode, NEVER fabricate an OAuth app/secret before HTTP 2xx!
      if (isLiveMutating($.model)) {
        return $.evolve({ modalSubmitting: true }).run(
          RegisterOAuthAppCommand.make({
            name,
            redirectUri,
            scopes,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              res.ok && res.app !== null
                ? AppMessage.OAuthAppRegisteredRemote({
                    clientId: res.app.clientId,
                    clientSecret: res.clientSecret,
                    error: null,
                    id: res.app.id,
                    name: res.app.name,
                    ok: true,
                    redirectUri: res.app.redirectUri,
                    scopes: [...res.app.scopes],
                  })
                : AppMessage.OAuthAppRegisteredRemote({
                    clientId: "",
                    clientSecret: null,
                    error: res.error,
                    id: "",
                    name,
                    ok: false,
                    redirectUri,
                    scopes: [],
                  }),
            ),
          ),
        );
      }

      return $.evolve({
        activeModal: "none" as const,
        newOAuthAppName: "",
        newOAuthRedirectUri: "",
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          oauthApps: [
            {
              clientId: `peal_oauth_${String(seq)}f1a`,
              createdAt: "Just now",
              id: `oauth_${String(seq)}`,
              name,
              redirectUri,
              scopes,
              status: "active" as const,
            },
            ...ws.oauthApps,
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `Registered "${name}"`, "success"),
      });
    },

    CreatedWebhookEndpoint: ($) => {
      const url = $.model.newWebhookUrl.trim();

      if (
        !url.startsWith("https://") ||
        $.model.newWebhookEvents.length === 0 ||
        $.model.modalSubmitting
      ) {
        return $.model;
      }

      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const events = toSubscribableWebhookEvents($.model.newWebhookEvents);

      if (isLiveMutating($.model)) {
        return $.evolve({ modalSubmitting: true }).run(
          RegisterWebhookCommand.make({
            events: [...events],
            url,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              res.ok
                ? AppMessage.RemoteWebhookCreated({
                    endpointId: res.data.endpointId,
                    error: null,
                    events: [...events],
                    ok: true,
                    secret: res.data.secret,
                    url,
                  })
                : AppMessage.RemoteWebhookCreated({
                    endpointId: "",
                    error: res.error,
                    events: [],
                    ok: false,
                    secret: "",
                    url,
                  }),
            ),
          ),
        );
      }

      return $.evolve({
        activeModal: "none" as const,
        newWebhookEvents: ["post.published", "post.failed", "social_account.reconnect_required"],
        newWebhookUrl: "",
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          webhooks: [
            {
              active: true,
              events: [...$.model.newWebhookEvents],
              id: `wh_${String(seq)}`,
              lastDeliveryStatus: "Pending first event",
              signingSecret: `whsec_demo_${String(seq)}92ab`,
              url,
            },
            ...ws.webhooks,
          ],
        })),
        toasts: appendToast($.model.toasts, seq, "Webhook endpoint created", "success"),
      });
    },

    CreatedWorkspace: ($) => {
      const seq = $.model.nextSeq;
      const rawName = $.model.newWorkspaceName.trim();
      const name = rawName.length > 0 ? rawName : `Workspace ${String(seq)}`;
      const slug = sanitizeSlug($.model.newWorkspaceSlug || name) || `workspace-${String(seq)}`;

      if (isLiveMutating($.model)) {
        if ($.model.modalSubmitting) {
          return $.model;
        }

        const acct = $.model.snapshot.account;

        return $.evolve({ modalSubmitting: true }).run(
          BootstrapWorkspaceCommand.make({
            name,
            slug,
            timeZone: "UTC",
            userEmail: acct.email,
            userId: acct.id ?? "",
            userName: acct.name,
            userTwoFactorEnabled: acct.mfaEnabled,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteWorkspaceBootstrapped({
                error: res.error,
                ok: res.ok,
                workspace: res.workspace,
              }),
            ),
          ),
        );
      }

      const template = activeWorkspaceOf($.model.snapshot);
      const newWorkspace: SampleWorkspace = {
        ...template,
        adAccounts: [],
        adCampaigns: [],
        apiKeys: [],
        auditLogs: [
          {
            action: "workspace.created",
            actor: $.model.snapshot.account.name,
            actorKind: "human",
            category: "workspace",
            id: `aud_ws_${String(seq)}`,
            ip: "198.51.100.14",
            target: `${name} (/${slug})`,
            timestamp: "Just now",
          },
        ],
        changeProposals: [],
        clientConnectLink: appUrl(`/connect/tok_${slug}`),
        connections: [],
        developerLogs: [],
        id: `ws_${slug}_${String(seq)}`,
        invitations: [],
        invoices: [],
        logoColor: "bg-emerald-600",
        logoInitials: initialsOf(name),
        mediaAssets: [],
        members: [
          {
            email: $.model.snapshot.account.email,
            id: `mem_owner_${String(seq)}`,
            mfaEnabled: $.model.snapshot.account.mfaEnabled,
            name: $.model.snapshot.account.name,
            role: "owner",
          },
        ],
        name,
        oauthApps: [],
        organicMetrics: [],
        planTier: "agency",
        posts: [],
        reviewDecisions: [],
        reviewShareLink: appUrl(`/review/wk_${slug}`),
        sampleDataActive: false,
        slug,
        webhooks: [],
        xPostsUsedThisMonth: 0,
      };

      return $.evolve({
        activeModal: "none" as const,
        newWorkspaceName: "",
        newWorkspaceSlug: "",
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          activeWorkspaceId: newWorkspace.id,
          workspaces: [...$.model.snapshot.workspaces, newWorkspace],
        },
        toasts: appendToast($.model.toasts, seq, `Workspace "${name}" created`, "success"),
        workspaceMenuOpen: false,
        ...syncDraftsForWorkspace(newWorkspace),
      }).run(AppNavigation.Publish.push({ params: { workspace: slug } }).pipe(Command.asNoop));
    },

    DeletedAccount: ($) => {
      const seq = $.model.nextSeq;

      if (isLiveMutating($.model)) {
        if ($.model.modalSubmitting) {
          return $.model;
        }

        const password = $.model.deleteAccountPassword.trim();

        return $.evolve({ modalSubmitting: true }).run(
          DeleteUserAccountCommand.make(password.length > 0 ? { password } : {}).pipe(
            Command.map((res) =>
              AppMessage.AccountDeletedRemote({
                error: res.ok ? null : res.error,
                ok: res.ok,
              }),
            ),
          ),
        );
      }

      const userId = $.model.snapshot.account.id ?? "";
      if (userId.length > 0) {
        clearUserPersistence(userId);
      }
      clearPersistedSessionScope();
      captureAppEvent("account_deleted");
      resetPostHogOnSignOut();

      return $.evolve({
        accountDeleted: true,
        activeModal: "none" as const,
        deleteAccountConfirm: "",
        deleteAccountPassword: "",
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "Account deletion scheduled", "warning"),
      });
    },

    DeletedMediaAsset: ($, { assetId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        mediaAssets: ws.mediaAssets.filter((asset) => asset.id !== assetId),
      }));

      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
      }

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: nextSnap,
        toasts: appendToast($.model.toasts, seq, "Media asset deleted", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          DeleteMediaAssetCommand.make({ mediaId: assetId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    DeletedOAuthApp: ($, { appId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        return $.evolve({ openRowMenuId: null }).run(
          DeleteOAuthAppCommand.make({ appId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.EnterpriseStateHydrated({
                authoritative: true,
                error: res.ok ? null : res.error,
                notice: res.ok ? "OAuth application deleted" : null,
                state: res.state,
                workspaceId: workspace.id,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          oauthApps: ws.oauthApps.filter((app) => app.id !== appId),
        })),
        toasts: appendToast($.model.toasts, seq, "OAuth application deleted", "info"),
      });
    },

    DeletedPost: ($, { postId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          posts: ws.posts.filter((post) => post.id !== postId),
        })),
        toasts: appendToast($.model.toasts, seq, "Post deleted", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          CancelPostCommand.make({ postId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    DeletedWebhook: ($, { webhookId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        webhooks: ws.webhooks.filter((hook) => hook.id !== webhookId),
      }));

      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
      }

      const next = $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: nextSnap,
        toasts: appendToast($.model.toasts, seq, "Webhook endpoint deleted", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RevokeWebhookCommand.make({ endpointId: webhookId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    DisconnectedAdAccount: ($, { accountId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          adAccounts: ws.adAccounts.filter((acct) => acct.id !== accountId),
        })),
        toasts: appendToast($.model.toasts, seq, "Ad account disconnected", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          DisconnectAdAccountCommand.make({
            adAccountId: accountId,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    DisconnectedConnection: ($, { connectionId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          connections: ws.connections.filter((conn) => conn.id !== connectionId),
        })),
        toasts: appendToast($.model.toasts, seq, "Connection disconnected", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          DisconnectSocialAccountCommand.make({
            socialAccountId: connectionId,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    DismissedBoostPrompt: ($) => $.evolve({ boostPostId: null }),

    DismissedSampleBanner: ($) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          sampleDataActive: false,
        })),
      }),

    DismissedToast: ($, { id }) =>
      $.evolve({
        toasts: $.model.toasts.filter((toast) => toast.id !== id),
      }),

    DownloadedAnalyticsCsv: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const rows =
        $.model.analyticsOriginFilter === "all"
          ? workspace.organicMetrics
          : workspace.organicMetrics.filter((row) => row.origin === $.model.analyticsOriginFilter);
      triggerCsvBlobDownload(
        buildOrganicCsv(rows),
        `peal-organic-${workspace.slug || "analytics"}.csv`,
      );
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "Downloaded organic analytics CSV", "success"),
      });
    },

    DuplicatedPost: ($, { postId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const source = workspace.posts.find((item) => item.id === postId);

      if (source === undefined) {
        return $.evolve({ openRowMenuId: null });
      }

      const seq = $.model.nextSeq;
      const copy: SamplePost = {
        ...source,
        failureReason: null,
        id: `post_copy_${String(seq)}`,
        linkedAdCampaignId: null,
        liveVerified: false,
        liveVerifiedNote: null,
        sortOrder: source.sortOrder + 1,
        status: "draft",
        title: `${source.title} (Copy)`,
      };

      const next = $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          posts: [copy, ...ws.posts],
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Duplicated "${source.title}" as draft`,
          "success",
        ),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          SavePostCommand.make({
            connections: [...workspace.connections],
            dayOfWeek: copy.dayOfWeek,
            editingPostId: null,
            instagramFormat: copy.instagramFormat,
            mediaIds: [...copy.mediaIds],
            mode: "draft",
            platforms: [...copy.platforms],
            scheduledAtLabel: copy.scheduledAtLabel,
            text: copy.text,
            threadFollowUp: copy.threadFollowUp,
            tiktokMode: copy.tiktokMode,
            timeZone: workspace.timezone,
            workspaceId: workspace.id,
            xOverrideText: copy.xOverrideText,
            xThreadFollowUpOverride: null,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    EmailAuthCompleted: (
      $,
      {
        authenticated,
        billingEnabled,
        email,
        error,
        githubEnabled,
        googleEnabled,
        name,
        oauthProviders,
        ok,
        redirected,
        requiresEmailVerification,
        sessions,
        twoFactorEnabled,
        twoFactorRequired,
        userId,
        workspaces,
      },
    ) => {
      if (!ok) {
        return $.evolve({
          authError: error ?? "Sign-in failed",
          authNotice: null,
          authSubmitting: false,
        });
      }

      if (redirected === true) {
        return $.evolve({
          authError: null,
          authNotice: null,
          authPassword: "",
          authSubmitting: false,
        });
      }

      if (twoFactorRequired) {
        return $.evolve({
          authError: null,
          authNotice: null,
          authPassword: "",
          authSubmitting: false,
          authTwoFactorCode: "",
          authTwoFactorRequired: true,
        });
      }

      if (requiresEmailVerification === true || !authenticated) {
        const seq = $.model.nextSeq;
        const notice =
          "Account created. Check your inbox and click the verification link before signing in.";

        return $.evolve({
          authError: null,
          authNotice: notice,
          authPassword: "",
          authStatus: "unauthenticated" as const,
          authSubmitting: false,
          authTwoFactorCode: "",
          authTwoFactorRequired: false,
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          nextSeq: seq + 1,
          oauthProviders,
          serverBillingEnabled: billingEnabled ?? $.model.serverBillingEnabled,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Check your email to verify your account",
            "info",
          ),
        });
      }

      const resolvedUserId = userId ?? $.model.snapshot.account.id ?? "";
      const resolvedName = name ?? email ?? "Member";
      const resolvedEmail = email ?? $.model.authEmail.trim();
      const nextAvatar = initialsOf(resolvedName);
      const mergedWorkspaces = workspaces.map((incoming) =>
        mergeHydratedWorkspace(
          resolvedUserId,
          $.model.snapshot.workspaces.find((existing) => existing.id === incoming.id),
          incoming,
        ),
      );
      const firstWs = mergedWorkspaces[0];

      if (resolvedUserId.length > 0) {
        identifyAppUser(resolvedUserId, { email: resolvedEmail, name: resolvedName });
      }

      const redirectTarget =
        $.model.route._tag === "Login" || $.model.route._tag === "Signup"
          ? $.model.route.search.redirect
          : undefined;
      const planParam = $.model.route._tag === "Signup" ? $.model.route.search.plan : undefined;

      if (firstWs === undefined) {
        savePersistedSessionScope(resolvedUserId, "");
        const emptySnap: WorkspaceSnapshot = {
          account: {
            ...makeEmptyWorkspaceSnapshot({
              email: resolvedEmail,
              id: resolvedUserId,
              name: resolvedName,
            }).account,
            mfaEnabled: twoFactorEnabled,
            sessions: [...sessions],
          },
          activeWorkspaceId: "",
          workspaces: [],
        };

        const evolvedNoWs = $.evolve({
          acctAvatarDraft: nextAvatar,
          acctDefaultWorkspaceDraft: "",
          acctEmailDraft: resolvedEmail,
          acctNameDraft: resolvedName,
          authError: null,
          authNotice: null,
          authPassword: "",
          authStatus: "authenticated" as const,
          authSubmitting: false,
          authTwoFactorCode: "",
          authTwoFactorRequired: false,
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          isDemoMode: false,
          oauthProviders,
          serverBillingEnabled: billingEnabled ?? $.model.serverBillingEnabled,
          snapshot: emptySnap,
        });

        if (
          redirectTarget !== undefined &&
          redirectTarget.startsWith("/") &&
          !redirectTarget.startsWith("//") &&
          typeof globalThis.window !== "undefined"
        ) {
          globalThis.window.location.assign(redirectTarget);

          return evolvedNoWs;
        }

        return evolvedNoWs.run(
          AppNavigation.OnboardingWelcome.replace({
            search: planParam !== undefined ? { plan: planParam } : {},
          }).pipe(Command.asNoop),
        );
      }

      setActiveBackendWorkspaceId(firstWs.id);
      savePersistedSessionScope(resolvedUserId, firstWs.id);
      saveDefaultWorkspaceSlug(firstWs.slug);
      groupAppWorkspace(firstWs.id, { name: firstWs.name, planTier: firstWs.planTier });

      const hydratedSnapshot: WorkspaceSnapshot = {
        account: {
          avatarInitials: nextAvatar,
          defaultWorkspaceSlug: firstWs.slug,
          email: resolvedEmail,
          githubConnected: false,
          githubHandle: "",
          googleConnected: false,
          googleEmail: "",
          id: resolvedUserId,
          mfaEnabled: twoFactorEnabled,
          mfaRecoveryRemaining: twoFactorEnabled ? 10 : 0,
          name: resolvedName,
          notifications: $.model.snapshot.account.notifications,
          sessions: [...sessions],
        },
        activeWorkspaceId: firstWs.id,
        workspaces: [...mergedWorkspaces],
      };

      const evolvedSignedIn = $.evolve({
        acctAvatarDraft: nextAvatar,
        acctDefaultWorkspaceDraft: firstWs.slug,
        acctEmailDraft: resolvedEmail,
        acctNameDraft: resolvedName,
        authError: null,
        authNotice: null,
        authPassword: "",
        authStatus: "authenticated" as const,
        authSubmitting: false,
        authTwoFactorCode: "",
        authTwoFactorRequired: false,
        composerDraft: makeDefaultComposerDraft(firstWs.connections),
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        isDemoMode: false,
        oauthProviders,
        serverBillingEnabled: billingEnabled ?? $.model.serverBillingEnabled,
        snapshot: hydratedSnapshot,
        ...syncDraftsForWorkspace(firstWs),
      });

      if (
        redirectTarget !== undefined &&
        redirectTarget.startsWith("/") &&
        !redirectTarget.startsWith("//") &&
        typeof globalThis.window !== "undefined"
      ) {
        globalThis.window.location.assign(redirectTarget);

        return evolvedSignedIn;
      }

      return evolvedSignedIn.run(
        AppNavigation.Publish.replace({ params: { workspace: firstWs.slug } }).pipe(Command.asNoop),
      );
    },

    EnterpriseStateHydrated: ($, { authoritative, error, notice, state, workspaceId }) => {
      const seq = $.model.nextSeq;

      if (error !== undefined && error !== null) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast($.model.toasts, seq, "Action failed", "danger", error),
        });
      }

      const decoded = Schema.decodeUnknownOption(EnterpriseBackendStateSchema)(state);
      if (Option.isNone(decoded)) {
        return notice !== undefined && notice !== null
          ? $.evolve({
              modalSubmitting: false,
              nextSeq: seq + 1,
              toasts: appendToast($.model.toasts, seq, notice, "info"),
            })
          : $.evolve({ modalSubmitting: false });
      }

      const remote = decoded.value;
      const activeId = activeWorkspaceOf($.model.snapshot).id;
      const isTargetActive = workspaceId === activeId;
      const useAuthoritative = authoritative === true || !$.model.isDemoMode;

      return $.evolve({
        modalSubmitting: false,
        ...(notice !== undefined && notice !== null
          ? {
              nextSeq: seq + 1,
              toasts: appendToast($.model.toasts, seq, notice, "success"),
            }
          : {}),
        ...(isTargetActive
          ? {
              samlCertificateDraft: useAuthoritative
                ? (remote.saml.certificate ?? "")
                : (remote.saml.certificate ?? $.model.samlCertificateDraft),
              samlDomainDraft: useAuthoritative
                ? remote.saml.domain
                : remote.saml.domain || $.model.samlDomainDraft,
              samlEntryPointDraft: useAuthoritative
                ? (remote.saml.entryPoint ?? "")
                : (remote.saml.entryPoint ?? $.model.samlEntryPointDraft),
              samlIssuerDraft: useAuthoritative
                ? (remote.saml.issuer ?? "")
                : (remote.saml.issuer ?? $.model.samlIssuerDraft),
              samlMetadataUrlDraft: useAuthoritative
                ? remote.saml.metadataUrl
                : remote.saml.metadataUrl || $.model.samlMetadataUrlDraft,
            }
          : {}),
        snapshot: {
          ...$.model.snapshot,
          workspaces: $.model.snapshot.workspaces.map((ws) =>
            ws.id === workspaceId
              ? mergeEnterpriseStateIntoWorkspace(ws, remote, { authoritative: useAuthoritative })
              : ws,
          ),
        },
      });
    },

    EnteredDemoMode: ($) => {
      const demoSnapshot = makeDemoWorkspaceSnapshot();
      const demoWs = activeWorkspaceOf(demoSnapshot);

      return $.evolve({
        authError: null,
        authStatus: "authenticated" as const,
        composerDraft: makeDefaultComposerDraft(demoWs.connections),
        isDemoMode: true,
        snapshot: demoSnapshot,
        ...syncDraftsForWorkspace(demoWs),
      }).run(AppNavigation.Demo.push().pipe(Command.asNoop));
    },

    ErasedWorkspace: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const seq = $.model.nextSeq;

      if (isLiveMutating($.model)) {
        if ($.model.modalSubmitting) {
          return $.model;
        }

        return $.evolve({ modalSubmitting: true }).run(
          EraseWorkspaceCommand.make({ workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.WorkspaceErasedRemote({
                error: res.ok ? null : res.error,
                ok: res.ok,
                workspaceId: workspace.id,
              }),
            ),
          ),
        );
      }

      const userId = $.model.snapshot.account.id ?? "";
      if (userId.length > 0 && workspace.id.length > 0) {
        clearWorkspacePersistence(userId, workspace.id);
      }
      captureAppEvent("workspace_erased", { workspaceId: workspace.id });

      return $.evolve({
        activeModal: "none" as const,
        deleteWorkspacePhrase: "",
        deleteWorkspaceSlugConfirm: "",
        erasureCompleted: true,
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "Workspace erasure initiated", "warning"),
      });
    },

    HoveredChartPoint: ($, { index }) => $.evolve({ hoveredChartIndex: index }),

    InvitationAccepted: ($, { error, ok, workspaceId }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          authError: error ?? "Could not accept invitation.",
          authSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Invitation could not be accepted",
            "danger",
            error ?? "Verify your invitation link and try again.",
          ),
        });
      }

      setActiveBackendWorkspaceId(workspaceId);
      saveDefaultWorkspaceSlug(workspaceId);

      return $.evolve({
        authError: null,
        authSubmitting: false,
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "Invitation accepted", "success"),
      }).run(
        makeSessionHydrateCommand(),
        AppNavigation.Publish.replace({ params: { workspace: workspaceId } }).pipe(Command.asNoop),
      );
    },

    InvitedMember: ($) => {
      const email = $.model.inviteEmail.trim();

      if (email.length === 0) {
        return $.model;
      }

      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const role = $.model.inviteRole;

      const next = $.evolve({
        activeModal: "none" as const,
        inviteEmail: "",
        membersTab: "invitations" as const,
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          invitations: [
            {
              email,
              id: `inv_${String(seq)}`,
              role,
              sentAt: "Just now",
            },
            ...ws.invitations,
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `Invitation sent to ${email}`, "success"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          InviteMemberCommand.make({ email, role, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    MediaFileUploadFailed: ($, { error, filename }) => {
      const seq = $.model.nextSeq;

      return $.evolve({
        modalSubmitting: false,
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, `Upload failed: ${filename}`, "danger", error),
      });
    },

    MediaFileUploaded: ($, { altText, byteSize, filename, mediaAssetId, mimeType, publicUrl }) => {
      const seq = $.model.nextSeq;
      const resolvedType = normalizeMediaTypeValue(mimeType);
      const isVideo = resolvedType === "video/mp4" || resolvedType === "video/quicktime";
      const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        mediaAssets: [
          {
            altText: altText.trim() || $.model.uploadAltText.trim() || filename,
            byteSize,
            contentType: resolvedType,
            dimensions: dimensionsForMediaType(resolvedType),
            durationLabel: isVideo ? "0:30" : null,
            filename,
            id: mediaAssetId,
            ...(publicUrl.length > 0 ? { publicUrl } : {}),
            zeroRecompression: true,
          },
          ...ws.mediaAssets,
        ],
      }));

      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
      }

      return $.evolve({
        activeModal: "none" as const,
        modalSubmitting: false,
        nextSeq: seq + 1,
        snapshot: nextSnap,
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Uploaded ${filename}`,
          "success",
          "Original bytes stored with zero re-compression.",
        ),
        uploadAltText: "",
        uploadFilename: "",
      });
    },

    MovedXLinkToSelfReply: ($) => {
      const moved = stripXLinksToReply($.model.composerDraft);

      return $.evolve({
        composerDraft: {
          ...$.model.composerDraft,
          threadFollowUp: moved.replyText,
          xLinkCapConfirmed: false,
          xOverrideText: moved.cleanedText,
          xThreadFollowUpOverride: null,
        },
      });
    },

    NavigatedAuthMode: ($, { mode }) => {
      const redirect =
        $.model.route._tag === "Login" || $.model.route._tag === "Signup"
          ? $.model.route.search.redirect
          : undefined;
      const plan = $.model.route._tag === "Signup" ? $.model.route.search.plan : undefined;

      return $.evolve({
        authError: null,
        authNotice: null,
        authTwoFactorCode: "",
        authTwoFactorRequired: false,
      }).run(
        (mode === "signup"
          ? AppNavigation.Signup.push({
              search: {
                ...(plan !== undefined ? { plan } : {}),
                ...(redirect !== undefined ? { redirect } : {}),
              },
            })
          : AppNavigation.Login.push({
              search: redirect !== undefined ? { redirect } : {},
            })
        ).pipe(Command.asNoop),
      );
    },

    NavigatedBackToWorkspace: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({
        identityMediaMenuOpen: false,
        mobileMenuOpen: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: false,
        workspaceMenuOpen: false,
      }).run(
        AppNavigation.Publish.push({
          params: { workspace: workspace.slug },
          search: { view: $.model.publishViewMode },
        }).pipe(Command.asNoop),
      );
    },

    NavigatedToLogin: ($) => {
      const redirectPath = currentBrowserRelativePath($.model.route);

      return $.evolve({ authError: null, authNotice: null }).run(
        AppNavigation.Login.push({
          search:
            redirectPath !== "/" && redirectPath !== "/login" ? { redirect: redirectPath } : {},
        }).pipe(Command.asNoop),
      );
    },

    NavigatedToSection: ($, { section }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({
        activeModal: "none" as const,
        commandPaletteOpen: false,
        commandQuery: "",
        identityMediaMenuOpen: false,
        mobileMenuOpen: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: false,
        workspaceMenuOpen: false,
      }).run(pushWorkspaceSection(section, workspace.slug));
    },

    NavigatedToSettings: ($, { page }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({
        activeModal: "none" as const,
        commandPaletteOpen: false,
        commandQuery: "",
        identityMediaMenuOpen: false,
        mobileMenuOpen: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: false,
        workspaceMenuOpen: false,
      }).run(pushSettingsPage(page, workspace.slug));
    },

    OAuthAppRegisteredRemote: (
      $,
      { clientId, clientSecret, error, id, name, ok, redirectUri, scopes },
    ) => {
      const seq = $.model.nextSeq;

      if (!ok) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not register OAuth application",
            "danger",
            error ?? "Server rejected the OAuth app registration.",
          ),
        });
      }

      return $.evolve({
        activeModal: clientSecret !== null ? ("tokenReveal" as const) : ("none" as const),
        copiedFieldId: null,
        modalSubmitting: false,
        newOAuthAppName: "",
        newOAuthRedirectUri: "",
        nextSeq: seq + 1,
        ...(clientSecret !== null
          ? {
              revealTokenLabel: `OAuth client secret (${name})`,
              revealTokenValue: clientSecret,
            }
          : {}),
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          oauthApps: [
            {
              clientId,
              createdAt: "Just now",
              id,
              name,
              redirectUri,
              scopes: [...scopes],
              status: "active" as const,
            },
            ...ws.oauthApps.filter((app) => app.id !== id && app.clientId !== clientId),
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `Registered "${name}"`, "success"),
      });
    },

    OAuthConsentCompleted: ($, { accepted, error, ok, redirected }) => {
      const seq = $.model.nextSeq;

      if (!ok) {
        return $.evolve({
          authError: error ?? "OAuth authorization failed. Check your session and try again.",
          authSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "OAuth consent failed",
            "danger",
            error ?? "Could not complete OAuth consent.",
          ),
        });
      }

      const workspace = activeWorkspaceOf($.model.snapshot);

      const consentNext = $.evolve({
        authError: null,
        authSubmitting: false,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          accepted ? "OAuth 2.1 access granted" : "OAuth 2.1 request denied",
          accepted ? "success" : "info",
        ),
      });

      if (redirected !== true && workspace.slug.length > 0) {
        return consentNext.run(
          AppNavigation.Publish.push({ params: { workspace: workspace.slug } }).pipe(
            Command.asNoop,
          ),
        );
      }

      return consentNext;
    },

    OpenedBillingPortal: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      if (!isLiveMutating($.model)) {
        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Stripe Billing Portal opens in live mode",
            "info",
          ),
        });
      }

      return $.evolve({}).run(
        OpenBillingPortalCommand.make({
          workspaceId: workspace.id,
          workspaceSlug: workspace.slug,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? "Opening Stripe Billing Portal…" : null,
            }),
          ),
        ),
      );
    },

    OpenedBoostForPost: ($, { postId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({
        adsTab: "overview" as const,
        boostPostId: postId,
        commandPaletteOpen: false,
        openRowMenuId: null,
      }).run(
        AppNavigation.Ads.push({ params: { workspace: workspace.slug } }).pipe(Command.asNoop),
      );
    },

    OpenedClientConnectPreview: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const token = workspace.clientConnectLink.split("/connect/")[1]?.split("?")[0]?.trim() ?? "";

      if (token.length === 0) {
        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast($.model.toasts, seq, "Generate a client connect link first", "info"),
        });
      }

      return $.evolve({
        activeModal: "none" as const,
        commandPaletteOpen: false,
        commandQuery: "",
      }).run(AppNavigation.Connect.push({ params: { token } }).pipe(Command.asNoop));
    },

    OpenedFilterCategory: ($, { categoryId }) =>
      $.evolve({
        activeFilterCategory: categoryId,
        filterPopoverQuery: "",
        openFilterBarMenu: "filter" as const,
        openRowMenuId: null,
      }),

    OpenedFilterShortcut: ($) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        openFilterBarMenu: $.model.openFilterBarMenu === "filter" ? null : ("filter" as const),
        openRowMenuId: null,
      }),

    OpenedModal: ($, { modal }) =>
      $.evolve({
        activeModal: modal,
        commandPaletteOpen: false,
        copiedFieldId: null,
        deleteAccountConfirm: "",
        deleteAccountPassword: "",
        deleteWorkspacePhrase: "",
        deleteWorkspaceSlugConfirm: "",
        identityMediaMenuOpen: false,
        modalSubmitting: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: false,
        workspaceMenuOpen: false,
      }),

    OpenedNewPost: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({
        activeModal: "none" as const,
        commandPaletteOpen: false,
        commandQuery: "",
        composerDraft: makeDefaultComposerDraft(workspace.connections),
        composerPreviewPlatform: workspace.connections[0]?.platform ?? null,
        composerSavedNotice: null,
      }).run(
        AppNavigation.PublishNew.push({ params: { workspace: workspace.slug } }).pipe(
          Command.asNoop,
        ),
      );
    },

    OpenedNewPostForDay: ($, { day }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const base = makeDefaultComposerDraft(workspace.connections);

      return $.evolve({
        commandPaletteOpen: false,
        composerDraft: {
          ...base,
          dayOfWeek: day,
          scheduledAtLabel: scheduledLabelForDayOfWeek(day, base.scheduledAtLabel),
        },
        composerPreviewPlatform: base.platforms[0] ?? null,
        composerSavedNotice: null,
      }).run(
        AppNavigation.PublishNew.push({ params: { workspace: workspace.slug } }).pipe(
          Command.asNoop,
        ),
      );
    },

    OpenedPostInComposer: ($, { postId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const found = workspace.posts.find((post) => post.id === postId);

      if (found === undefined) {
        return $.model;
      }

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        composerDraft: postToDraft(found),
        composerPreviewPlatform: found.platforms[0] ?? null,
        composerSavedNotice: null,
        openRowMenuId: null,
      }).run(
        AppNavigation.PublishPost.push({
          params: { postId: found.id, workspace: workspace.slug },
        }).pipe(Command.asNoop),
      );
    },

    OpenedReviewBatchPreview: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        const postIds = workspace.posts
          .filter((post) => post.status === "inReview" || post.status === "draft")
          .map((post) => post.id);
        if (postIds.length === 0) {
          const seq = $.model.nextSeq;

          return $.evolve({
            commandPaletteOpen: false,
            commandQuery: "",
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              "Create or submit at least one post before sharing a review link",
              "info",
            ),
          });
        }

        return $.evolve({ commandPaletteOpen: false, commandQuery: "" }).run(
          CreateReviewBatchCommand.make({
            postIds,
            title: `${workspace.name} Review Batch`,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.ReviewBatchCreated({
                error: res.ok ? null : res.error,
                ok: res.ok,
                reviewUrl: res.ok ? res.data.reviewUrl : "",
              }),
            ),
          ),
        );
      }

      const token = reviewTokenOf(workspace.reviewShareLink);
      if (token.length === 0) {
        const seq = $.model.nextSeq;

        return $.evolve({
          commandPaletteOpen: false,
          commandQuery: "",
          nextSeq: seq + 1,
          toasts: appendToast($.model.toasts, seq, "No review link available yet", "info"),
        });
      }

      return $.evolve({ commandPaletteOpen: false, commandQuery: "" }).run(
        AppNavigation.Review.push({
          params: { token },
        }).pipe(Command.asNoop),
      );
    },

    PickedUploadFile: ($) => {
      // Populate filename & media type while KEEPING the modal open so the user can enter Alt text!
      if (typeof globalThis.document === "undefined") {
        return $.model;
      }

      const input = globalThis.document.getElementById("modal-upload-file");
      if (!(input instanceof HTMLInputElement)) {
        return $.model;
      }

      const file = input.files?.[0];
      if (file === undefined) {
        return $.model;
      }

      return $.evolve({
        uploadFilename: file.name,
        uploadMediaType: normalizeMediaTypeValue(file.type),
      });
    },

    PostSavedRemote: ($, { draft, error, ok, postId, status }) => {
      const seq = $.model.nextSeq;
      if (!ok || postId.length === 0) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not save post",
            "danger",
            error ?? "Server rejected this post.",
          ),
        });
      }

      const workspace = activeWorkspaceOf($.model.snapshot);
      const existingPost = workspace.posts.find((item) => item.id === postId);
      const nextPost: SamplePost = {
        dayOfWeek: draft.dayOfWeek,
        draftPreservedOnFailure: false,
        failureReason: null,
        firstComment: draft.firstComment,
        id: postId,
        instagramFormat: draft.instagramFormat,
        linkedAdCampaignId: existingPost?.linkedAdCampaignId ?? null,
        liveVerified: existingPost?.liveVerified ?? false,
        liveVerifiedNote: existingPost?.liveVerifiedNote ?? null,
        mediaIds: [...draft.mediaIds],
        platforms: [...draft.platforms],
        scheduledAtLabel: draft.scheduledAtLabel,
        sortOrder: existingPost?.sortOrder ?? 202612181000 + seq,
        status,
        text: draft.text,
        threadFollowUp: draft.threadFollowUp,
        tiktokMode: draft.tiktokMode,
        title: draft.title.trim().length > 0 ? draft.title.trim() : "Untitled post",
        xOverrideText: draft.xOverrideText,
        ...(draft.xThreadFollowUpOverride !== undefined && draft.xThreadFollowUpOverride !== null
          ? { xThreadFollowUpOverride: draft.xThreadFollowUpOverride }
          : {}),
      };

      if (status === "scheduled") {
        captureAppEvent("post_scheduled", {
          platformCount: draft.platforms.length,
          status,
        });
      }

      const nextSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => {
        const exists = ws.posts.some((item) => item.id === postId);
        const posts = exists
          ? ws.posts.map((item) => (item.id === postId ? nextPost : item))
          : [nextPost, ...ws.posts];

        return { ...ws, posts };
      });
      persistWorkspaceLocalMeta(nextSnapshot.account.id ?? "", activeWorkspaceOf(nextSnapshot));

      const savedStatusLabel: Readonly<Record<"draft" | "inReview" | "scheduled", string>> = {
        draft: "Draft saved",
        inReview: "Sent for client review",
        scheduled: "Post scheduled",
      };
      const statusPhrase = savedStatusLabel[status];

      const nextState = $.evolve({
        composerDraft: { ...draft, editingPostId: postId },
        composerSavedNotice: `${statusPhrase}: "${nextPost.title}".`,
        nextSeq: seq + 1,
        snapshot: nextSnapshot,
        toasts: appendToast($.model.toasts, seq, statusPhrase, "success", nextPost.title),
      });

      const cmds = [];
      if ($.model.route._tag === "PublishNew") {
        cmds.push(
          AppNavigation.PublishPost.replace({
            params: { postId, workspace: workspace.slug },
          }).pipe(Command.asNoop),
        );
      }
      if (workspace.id.length > 0) {
        cmds.push(makeHydrateWorkspaceCmd($.model, activeWorkspaceOf(nextSnapshot)));
      }

      return cmds.length > 0 ? nextState.run(...cmds) : nextState;
    },

    PressedEscape: ($) => {
      if ($.model.openFilterBarMenu === "filter" && $.model.activeFilterCategory !== null) {
        return $.evolve({
          activeFilterCategory: null,
          filterPopoverQuery: "",
        });
      }

      if ($.model.activeModal !== "none") {
        return $.evolve({ ...modalClosePatch, modalSubmitting: false });
      }

      if (
        $.model.commandPaletteOpen ||
        $.model.identityMediaMenuOpen ||
        $.model.openFilterBarMenu !== null ||
        $.model.openRowMenuId !== null ||
        $.model.userMenuOpen ||
        $.model.workspaceMenuOpen ||
        $.model.welcomeHelpOpen
      ) {
        return $.evolve(overlayClosePatch);
      }

      const inComposer =
        $.model.route._tag === "PublishNew" || $.model.route._tag === "PublishPost";

      if (inComposer) {
        const workspace = activeWorkspaceOf($.model.snapshot);

        return $.evolve({ composerSavedNotice: null }).run(
          AppNavigation.Publish.push({
            params: { workspace: workspace.slug },
            search: { view: $.model.publishViewMode },
          }).pipe(Command.asNoop),
        );
      }

      if (isSettingsRoute($.model.route)) {
        const workspace = activeWorkspaceOf($.model.snapshot);

        return $.model.mobileMenuOpen
          ? $.evolve({ mobileMenuOpen: false })
          : $.evolve({ mobileMenuOpen: false }).run(
              AppNavigation.Publish.push({
                params: { workspace: workspace.slug },
                search: { view: $.model.publishViewMode },
              }).pipe(Command.asNoop),
            );
      }

      return $.model;
    },

    PublicConnectLoaded: ($, { allowedAdNetworks, allowedPlatforms, error, label, ok, token }) => {
      const fromUrl = parseConnectedFromLocationSearch();

      return $.evolve({
        publicConnect: {
          allowedAdNetworks: [...allowedAdNetworks],
          allowedPlatforms: [...allowedPlatforms],
          connectedAdNetworks: [...fromUrl.adNetworks],
          connectedPlatforms: [...fromUrl.platforms],
          error: ok ? fromUrl.oauthError : (error ?? "Connect link is invalid or expired."),
          label,
          loading: false,
          token,
        },
      });
    },

    PublicReviewLoaded: ($, { error, ok, posts, reviewBatchId, title, token }) =>
      $.evolve({
        publicReview: {
          decisions: [],
          error: ok ? null : (error ?? "Review link is invalid or expired."),
          loading: false,
          posts: [...posts],
          reviewBatchId,
          title,
          token,
        },
      }),

    ReconnectedConnection: ($, { connectionId }) => {
      captureAppEvent("connection_connected", { connectionId });
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const found = workspace.connections.find((item) => item.id === connectionId);

      if (isLiveMutating($.model) && found !== undefined) {
        return $.evolve({ nextSeq: seq + 1, openRowMenuId: null }).run(
          StartSocialOAuthCommand.make({
            platform: found.platform,
            returnTo: appUrl(`/${workspace.slug}/settings/connections?connected=${found.platform}`),
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? `Redirecting to ${found.platform} OAuth…` : null,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          connections: ws.connections.map((connection) =>
            connection.id === connectionId
              ? { ...connection, expiresInDays: null, health: "connected" as const }
              : connection,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "OAuth connection reconnected", "success"),
      });
    },

    RecordedReviewDecision: ($, { decision, postId }) => {
      const reviewer = $.model.reviewerName.trim();
      const comment = $.model.reviewCommentDrafts[postId] ?? "";

      if (decision === "approved") {
        captureAppEvent("review_batch_approved", { postId });
      }

      const nextDecision: SampleReviewDecision = {
        comment,
        decidedAt: isLiveMutating($.model) ? formatTodayUtcLabel() : "Dec 16, 2026",
        decision,
        postId,
        reviewerName: reviewer,
      };

      const nextPublicReview =
        $.model.publicReview !== null
          ? {
              ...$.model.publicReview,
              decisions: $.model.publicReview.decisions.some((item) => item.postId === postId)
                ? $.model.publicReview.decisions.map((item) =>
                    item.postId === postId ? nextDecision : item,
                  )
                : [...$.model.publicReview.decisions, nextDecision],
            }
          : null;

      const next = $.evolve({
        publicReview: nextPublicReview,
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => {
          const exists = workspace.reviewDecisions.some((item) => item.postId === postId);

          return {
            ...workspace,
            posts:
              decision === "approved"
                ? workspace.posts.map((post) =>
                    post.id === postId && post.status === "inReview"
                      ? { ...post, status: "scheduled" as const }
                      : post,
                  )
                : workspace.posts,
            reviewDecisions: exists
              ? workspace.reviewDecisions.map((item) =>
                  item.postId === postId ? nextDecision : item,
                )
              : [...workspace.reviewDecisions, nextDecision],
          };
        }),
      });

      if (isLiveMutating($.model) && $.model.route._tag === "Review") {
        return next.run(
          SubmitPublicReviewDecisionCommand.make({
            comment: comment.trim().length > 0 ? comment.trim() : null,
            decision,
            postId,
            reviewerName: reviewer,
            token: $.model.route.params.token,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? "Review decision recorded" : null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RegeneratedRecoveryCodes: ($) => {
      const seq = $.model.nextSeq;

      if (isLiveMutating($.model)) {
        const password = $.model.acctMfaPasswordDraft;
        if (password.length === 0) {
          return $.evolve({
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              "Enter your current password to regenerate recovery codes",
              "warning",
            ),
          });
        }

        return $.evolve({ nextSeq: seq + 1 }).run(
          RegenerateBackupCodesCommand.make({ password }).pipe(
            Command.map((res) =>
              AppMessage.RemoteBackupCodesCompleted({
                backupCodes: [...res.backupCodes],
                error: res.error,
                ok: res.ok,
              }),
            ),
          ),
        );
      }

      const codes = generateRecoveryCodes(seq);

      return $.evolve({
        activeModal: "recoveryCodes" as const,
        copiedFieldId: null,
        nextSeq: seq + 1,
        recoveryCodes: codes,
        snapshot: {
          ...$.model.snapshot,
          account: { ...$.model.snapshot.account, mfaRecoveryRemaining: 10 },
        },
        toasts: appendToast($.model.toasts, seq, "10 new recovery codes generated", "success"),
      });
    },

    RejectedAdProposal: ($, { proposalId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          changeProposals: ws.changeProposals.map((proposal) =>
            proposal.id === proposalId ? { ...proposal, status: "rejected" as const } : proposal,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "Change Sheet rejected", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RejectAdChangeCommand.make({
            proposalId,
            reason: "Rejected by workspace owner",
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RemoteActionCompleted: ($, { error, ok, successMessage }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (!ok) {
        return $.evolve({
          authError:
            $.model.route._tag === "Invite" ? (error ?? "Request failed") : $.model.authError,
          authSubmitting: false,
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Action failed",
            "danger",
            error ?? "The server rejected this request.",
          ),
        });
      }

      const next = $.evolve({
        authSubmitting: false,
        modalSubmitting: false,
        ...(successMessage !== null
          ? {
              nextSeq: seq + 1,
              toasts: appendToast($.model.toasts, seq, successMessage, "success"),
            }
          : {}),
      });

      if (isLiveMutating($.model) && $.model.route._tag === "Invite") {
        return next.run(makeSessionHydrateCommand());
      }

      if (
        isLiveMutating($.model) &&
        workspace.id.length > 0 &&
        $.model.authStatus === "authenticated"
      ) {
        return next.run(makeHydrateWorkspaceCmd($.model, workspace));
      }

      return next;
    },

    RemoteBackupCodesCompleted: ($, { backupCodes, error, ok }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not regenerate backup codes",
            "danger",
            error ?? "Check your password and try again.",
          ),
        });
      }

      return $.evolve({
        acctMfaPasswordDraft: "",
        activeModal: "recoveryCodes" as const,
        copiedFieldId: null,
        nextSeq: seq + 1,
        recoveryCodes: [...backupCodes],
        snapshot: {
          ...$.model.snapshot,
          account: { ...$.model.snapshot.account, mfaRecoveryRemaining: backupCodes.length },
        },
        toasts: appendToast($.model.toasts, seq, "New recovery codes generated", "success"),
      });
    },

    RemoteMfaToggleCompleted: (
      $,
      { backupCodes, enabled, error, ok, pendingVerification, totpUri },
    ) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not update MFA",
            "danger",
            error ?? "Check your current password and try again.",
          ),
        });
      }

      if (pendingVerification === true && totpUri !== undefined && totpUri.length > 0) {
        return $.evolve({
          acctMfaPasswordDraft: "",
          activeModal: "twoFactorSetup" as const,
          copiedFieldId: null,
          pendingMfaBackupCodes: [...backupCodes],
          pendingMfaTotpUri: totpUri,
          twoFactorSetupCode: "",
          twoFactorSetupError: null,
        });
      }

      return $.evolve({
        acctMfaPasswordDraft: "",
        ...(enabled && backupCodes.length > 0
          ? { activeModal: "recoveryCodes" as const, recoveryCodes: [...backupCodes] }
          : {}),
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            mfaEnabled: enabled,
            mfaRecoveryRemaining: enabled ? backupCodes.length : 0,
          },
        },
        toasts: appendToast(
          $.model.toasts,
          seq,
          enabled ? "Authenticator app MFA enabled" : "Authenticator app MFA disabled",
          "success",
        ),
      });
    },

    RemoteMfaVerifiedCompleted: ($, { error, ok }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          modalSubmitting: false,
          twoFactorSetupError:
            error ?? "Invalid authenticator code. Check your app clock and try again.",
        });
      }

      const codes = [...$.model.pendingMfaBackupCodes];

      return $.evolve({
        activeModal: codes.length > 0 ? ("recoveryCodes" as const) : ("none" as const),
        copiedFieldId: null,
        modalSubmitting: false,
        nextSeq: seq + 1,
        pendingMfaBackupCodes: [],
        pendingMfaTotpUri: "",
        recoveryCodes: codes,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            mfaEnabled: true,
            mfaRecoveryRemaining: codes.length > 0 ? codes.length : 10,
          },
        },
        toasts: appendToast($.model.toasts, seq, "Authenticator app MFA enabled", "success"),
        twoFactorSetupCode: "",
        twoFactorSetupError: null,
      });
    },

    RemoteWebhookCreated: ($, { endpointId, error, events, ok, secret, url }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not create webhook",
            "danger",
            error ?? "Server rejected webhook endpoint.",
          ),
        });
      }

      const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        webhooks: [
          {
            active: true,
            events: [...events],
            id: endpointId,
            lastDeliveryStatus: "Pending first event",
            signingSecret: secret,
            url,
          },
          ...ws.webhooks,
        ],
      }));

      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
      }

      return $.evolve({
        activeModal: "tokenReveal" as const,
        copiedFieldId: null,
        modalSubmitting: false,
        newWebhookEvents: ["post.published", "post.failed", "social_account.reconnect_required"],
        newWebhookUrl: "",
        nextSeq: seq + 1,
        revealTokenLabel: "Webhook signing secret",
        revealTokenValue: secret,
        snapshot: nextSnap,
        toasts: appendToast($.model.toasts, seq, "Webhook endpoint created", "success"),
      });
    },

    RemoteWorkspaceBootstrapped: ($, { error, ok, workspace }) => {
      const seq = $.model.nextSeq;
      if (!ok || workspace === null) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not create workspace",
            "danger",
            error ?? "Workspace creation failed.",
          ),
        });
      }

      setActiveBackendWorkspaceId(workspace.id);
      saveDefaultWorkspaceSlug(workspace.slug);
      if ($.model.snapshot.account.id) {
        savePersistedSessionScope($.model.snapshot.account.id, workspace.id);
      }
      groupAppWorkspace(workspace.id, { name: workspace.name, planTier: workspace.planTier });

      return $.evolve({
        acctDefaultWorkspaceDraft: workspace.slug,
        activeModal: "none" as const,
        composerDraft: makeDefaultComposerDraft(workspace.connections),
        modalSubmitting: false,
        newWorkspaceName: "",
        newWorkspaceSlug: "",
        nextSeq: seq + 1,
        onboardingWorkspaceName: "",
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            defaultWorkspaceSlug: workspace.slug,
          },
          activeWorkspaceId: workspace.id,
          workspaces: [...$.model.snapshot.workspaces, workspace],
        },
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Workspace "${workspace.name}" created`,
          "success",
        ),
        workspaceMenuOpen: false,
        ...syncDraftsForWorkspace(workspace),
      }).run(
        AppNavigation.Publish.replace({ params: { workspace: workspace.slug } }).pipe(
          Command.asNoop,
        ),
      );
    },

    RemovedByoXApp: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      if (isLiveMutating($.model)) {
        return $.evolve({}).run(
          DeleteByoXAppCommand.make({ workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.ByoXAppUpdatedRemote({
                clientId: null,
                configured: false,
                error: res.ok ? null : res.error,
                ok: res.ok,
              }),
            ),
          ),
        );
      }

      const seq = $.model.nextSeq;

      return $.evolve({
        byoXClientIdDraft: "",
        byoXClientSecretDraft: "",
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          byoXAppClientId: null,
          byoXAppConfigured: false,
        })),
        toasts: appendToast($.model.toasts, seq, "BYO X App removed", "info"),
      });
    },

    RemovedMember: ($, { memberId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const target = workspace.members.find((item) => item.id === memberId);
      const ownerCount = workspace.members.filter((item) => item.role === "owner").length;
      const seq = $.model.nextSeq;

      if (target?.role === "owner" && ownerCount <= 1) {
        return $.evolve({
          nextSeq: seq + 1,
          openRowMenuId: null,
          toasts: appendToast($.model.toasts, seq, "Cannot remove sole workspace owner", "warning"),
        });
      }

      const next = $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          members: ws.members.filter((member) => member.id !== memberId),
        })),
        toasts: appendToast($.model.toasts, seq, "Member removed from workspace", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RemoveMemberCommand.make({ userId: memberId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RemovedPaymentMethod: ($) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          cardOnFile: null,
        })),
        toasts: appendToast($.model.toasts, seq, "Payment method removed", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RemovePaymentMethodCommand.make({ workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RemovedXLinksForCloud: ($) => {
      const stripped = stripXLinksForCloud($.model.composerDraft);
      const seq = $.model.nextSeq;
      const hasBluesky = $.model.composerDraft.platforms.includes("bluesky");

      return $.evolve({
        composerDraft: {
          ...$.model.composerDraft,
          // Preserve shared threadFollowUp intact for Bluesky by placing X-stripped follow-up in xThreadFollowUpOverride!
          ...(hasBluesky
            ? { xThreadFollowUpOverride: stripped.replyText }
            : { threadFollowUp: stripped.replyText, xThreadFollowUpOverride: null }),
          xLinkCapConfirmed: false,
          xOverrideText: stripped.cleanedText,
        },
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Removed outbound links from X copy",
          "info",
          "Links remain intact on your other selected connections.",
        ),
      });
    },

    ResetAuditDisplay: ($) =>
      $.evolve({
        auditDisplayProps: [...defaultAuditDisplayProps],
        auditSort: "newest" as const,
      }),

    ResetClientConnectLink: ($) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        if ($.model.modalSubmitting) {
          return $.model;
        }

        return $.evolve({ copiedFieldId: null, modalSubmitting: true }).run(
          CreateConnectLinkCommand.make({
            allowedAdNetworks: ["meta", "google"],
            allowedPlatforms: [
              "linkedin",
              "x",
              "instagram",
              "facebook",
              "tiktok",
              "youtube",
              "threads",
              "bluesky",
            ],
            label: `${workspace.name} Client Connect`,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.ClientConnectLinkCreated({
                connectUrl: res.ok ? res.data.connectUrl : "",
                error: res.ok ? null : res.error,
                ok: res.ok,
              }),
            ),
          ),
        );
      }

      const nextLink = appUrl(`/connect/tok_${workspace.slug}_${String(seq)}`);

      return $.evolve({
        copiedFieldId: null,
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          clientConnectLink: nextLink,
        })),
        toasts: appendToast($.model.toasts, seq, "Client connect link reset", "success"),
      });
    },

    ResetConnectionsDisplay: ($) =>
      $.evolve({
        connectionsDisplayProps: [...defaultConnectionsDisplayProps],
        connectionsOnlyExpiring: false,
        connectionsSort: "name" as const,
      }),

    ResetDevLogsDisplay: ($) =>
      $.evolve({
        devLogSort: "newest" as const,
        devLogsDisplayProps: [...defaultDevLogsDisplayProps],
        devLogsShowChart: true,
      }),

    ResetMediaDisplay: ($) =>
      $.evolve({
        mediaDisplayProps: [...defaultMediaDisplayProps],
        mediaLayout: "grid" as const,
        mediaSort: "name" as const,
      }),

    ResetMembersDisplay: ($) =>
      $.evolve({
        membersDisplayProps: [...defaultMembersDisplayProps],
        membersSort: "name" as const,
      }),

    ResetPublishDisplay: ($) => {
      const next = $.evolve({
        publishDensity: "cards" as const,
        publishDisplayProps: [...defaultPublishDisplayProps],
        publishShowPublished: true,
        publishSort: "soonest" as const,
        publishViewMode: "list" as const,
      });

      if ($.model.publishViewMode !== "list") {
        const workspace = activeWorkspaceOf($.model.snapshot);

        return next.run(
          AppNavigation.Publish.replace({
            params: { workspace: workspace.slug },
            search: { view: "list" },
          }).pipe(Command.asNoop),
        );
      }

      return next;
    },

    RetriedFailedPost: ($, { postId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const target = workspace.posts.find((item) => item.id === postId);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          posts: ws.posts.map((post) =>
            post.id === postId
              ? {
                  ...post,
                  draftPreservedOnFailure: false,
                  failureReason: null,
                  status: "scheduled" as const,
                }
              : post,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "Post re-queued for publishing", "success"),
      });

      if (isLiveMutating($.model) && target !== undefined) {
        return next.run(
          SavePostCommand.make({
            connections: [...workspace.connections],
            dayOfWeek: target.dayOfWeek,
            editingPostId: target.id,
            instagramFormat: target.instagramFormat,
            mediaIds: [...target.mediaIds],
            mode: "schedule",
            platforms: [...target.platforms],
            scheduledAtLabel: target.scheduledAtLabel,
            text: target.text,
            threadFollowUp: target.threadFollowUp,
            tiktokMode: target.tiktokMode,
            timeZone: workspace.timezone,
            workspaceId: workspace.id,
            xOverrideText: target.xOverrideText,
            xThreadFollowUpOverride: null,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    ReviewBatchCreated: ($, { error, ok, reviewUrl }) => {
      const seq = $.model.nextSeq;
      if (!ok || reviewUrl.length === 0) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not create review link",
            "danger",
            error ?? "Server rejected review batch creation.",
          ),
        });
      }

      copyTextSafely(reviewUrl);
      const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        reviewShareLink: reviewUrl,
      }));
      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
      }

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: nextSnap,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Review link created & copied",
          "success",
          reviewUrl,
        ),
      });
    },

    RevokedAllOtherSessions: ($) => {
      const seq = $.model.nextSeq;

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            sessions: $.model.snapshot.account.sessions.filter((session) => session.current),
          },
        },
        toasts: appendToast($.model.toasts, seq, "All other sessions revoked", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RevokeOtherAccountSessionsCommand.make({}).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RevokedApiKey: ($, { keyId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        return $.evolve({ openRowMenuId: null }).run(
          RevokeApiKeyCommand.make({ keyId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.EnterpriseStateHydrated({
                authoritative: true,
                error: res.ok ? null : res.error,
                notice: res.ok ? "API key revoked" : null,
                state: res.state,
                workspaceId: workspace.id,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          apiKeys: ws.apiKeys.filter((item) => item.id !== keyId),
        })),
        toasts: appendToast($.model.toasts, seq, "API key revoked", "info"),
      });
    },

    RevokedInvitation: ($, { invitationId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          invitations: ws.invitations.filter((inv) => inv.id !== invitationId),
        })),
        toasts: appendToast($.model.toasts, seq, "Invitation revoked", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RevokeInvitationCommand.make({ invitationId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RevokedOAuthApp: ($, { appId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        return $.evolve({ openRowMenuId: null }).run(
          RevokeOAuthAppCommand.make({ appId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.EnterpriseStateHydrated({
                authoritative: true,
                error: res.ok ? null : res.error,
                notice: res.ok ? "OAuth application revoked" : null,
                state: res.state,
                workspaceId: workspace.id,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          oauthApps: ws.oauthApps.map((app) =>
            app.id === appId ? { ...app, status: "revoked" as const } : app,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "OAuth application revoked", "info"),
      });
    },

    RevokedSession: ($, { sessionId }) => {
      const seq = $.model.nextSeq;

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            sessions: $.model.snapshot.account.sessions.filter(
              (session) => session.id !== sessionId || session.current,
            ),
          },
        },
        toasts: appendToast($.model.toasts, seq, "Session revoked", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RevokeAccountSessionCommand.make({ token: sessionId }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RolledBackAdProposal: ($, { proposalId }) => {
      captureAppEvent("ad_change_rolled_back", { proposalId });
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          changeProposals: ws.changeProposals.map((proposal) =>
            proposal.id === proposalId
              ? {
                  ...proposal,
                  status: "rolledBack" as const,
                  verificationNote:
                    "Reverted live campaign state to pre-change snapshot via 1-click rollback.",
                }
              : proposal,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "Ad change rolled back live", "info"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RollbackAdChangeCommand.make({ proposalId, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    RotatedScimToken: ($) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      // In live browser mode, NEVER fabricate a fake SCIM token before HTTP 2xx!
      if (isLiveMutating($.model)) {
        return $.evolve({ copiedFieldId: null }).run(
          RotateScimTokenCommand.make({ workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              res.ok && res.scim !== null
                ? AppMessage.ScimTokenRotatedRemote({
                    error: null,
                    ok: true,
                    token: res.token,
                    tokenPrefix: res.scim.tokenPrefix,
                  })
                : AppMessage.ScimTokenRotatedRemote({
                    error: res.error,
                    ok: false,
                    token: "",
                    tokenPrefix: "",
                  }),
            ),
          ),
        );
      }

      const prefix = `peal_scim_${String(seq)}b`;
      const fullSecret = `${prefix}94c8e1d7a2f06b3e`;

      return $.evolve({
        activeModal: "tokenReveal" as const,
        copiedFieldId: null,
        nextSeq: seq + 1,
        revealTokenLabel: "SCIM bearer token",
        revealTokenValue: fullSecret,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          scim: { ...ws.scim, tokenPrefix: prefix },
        })),
        toasts: appendToast($.model.toasts, seq, "SCIM bearer token rotated", "success"),
      });
    },

    RotatedWebhookSecret: ($, { webhookId }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        const hook = workspace.webhooks.find((item) => item.id === webhookId);
        if (hook === undefined) {
          return $.evolve({ openRowMenuId: null });
        }

        return $.evolve({ openRowMenuId: null }).run(
          RotateWebhookEndpointCommand.make({
            events: [...toSubscribableWebhookEvents(hook.events)],
            oldEndpointId: hook.id,
            url: hook.url,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.WebhookRotatedRemote({
                error: res.ok ? null : res.error,
                newEndpointId: res.ok ? res.data.endpointId : "",
                ok: res.ok,
                oldEndpointId: hook.id,
                secret: res.ok ? res.data.secret : "",
              }),
            ),
          ),
        );
      }

      const nextSecret = `whsec_demo_rot_${String(seq)}e9a1f4c2`;

      return $.evolve({
        activeModal: "tokenReveal" as const,
        copiedFieldId: null,
        nextSeq: seq + 1,
        openRowMenuId: null,
        revealTokenLabel: "Webhook signing secret",
        revealTokenValue: nextSecret,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          webhooks: ws.webhooks.map((hook) =>
            hook.id === webhookId ? { ...hook, signingSecret: nextSecret } : hook,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "Webhook signing secret rotated", "success"),
      });
    },

    SamlDomainVerifiedRemote: ($, { error, reason, state, verified, workspaceId }) => {
      const seq = $.model.nextSeq;
      const decoded = Schema.decodeUnknownOption(EnterpriseBackendStateSchema)(state);

      return $.evolve({
        nextSeq: seq + 1,
        samlVerifyingDomain: false,
        ...(Option.isSome(decoded)
          ? {
              snapshot: {
                ...$.model.snapshot,
                workspaces: $.model.snapshot.workspaces.map((ws) =>
                  ws.id === workspaceId
                    ? mergeEnterpriseStateIntoWorkspace(ws, decoded.value, { authoritative: true })
                    : ws,
                ),
              },
            }
          : {}),
        toasts: appendToast(
          $.model.toasts,
          seq,
          verified ? "SAML domain DNS verified" : "DNS TXT record not found yet",
          verified ? "success" : "warning",
          verified ? undefined : (reason ?? error ?? undefined),
        ),
      });
    },

    SamlSsoCompleted: ($, { error, ok }) =>
      ok
        ? $.evolve({ authSubmitting: false })
        : $.evolve({
            authError: error ?? "No active SAML 2.0 identity provider found for that domain.",
            authSubmitting: false,
          }),

    SavedAccountDefaultWorkspace: ($) => {
      const seq = $.model.nextSeq;
      saveDefaultWorkspaceSlug($.model.acctDefaultWorkspaceDraft);

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            defaultWorkspaceSlug: $.model.acctDefaultWorkspaceDraft,
          },
        },
        toasts: appendToast($.model.toasts, seq, "Default workspace updated", "success"),
      });
    },

    SavedAccountIdentity: ($) => {
      const current = $.model.snapshot.account;
      const trimmedName = $.model.acctNameDraft.trim();
      const trimmedEmail = $.model.acctEmailDraft.trim();
      const nextName = trimmedName.length > 0 ? trimmedName : current.name;
      const nextEmail = trimmedEmail.length > 0 ? trimmedEmail : current.email;
      const nextAvatar = $.model.acctAvatarDraft;
      const nameChanged = nextName !== current.name;
      const emailChanged = nextEmail !== current.email;
      const avatarChanged = nextAvatar !== current.avatarInitials;

      if (!nameChanged && !emailChanged && !avatarChanged) {
        return $.model;
      }

      const seq = $.model.nextSeq;
      let toastMessage = "Account settings updated";

      if (emailChanged && !nameChanged && !avatarChanged) {
        toastMessage = "Verification link sent to new email";
      } else if (nameChanged && !emailChanged && !avatarChanged) {
        toastMessage = "Account name updated";
      } else if (avatarChanged && !nameChanged && !emailChanged) {
        toastMessage = "Avatar updated";
      }

      const next = $.evolve({
        acctEmailDraft: nextEmail,
        acctNameDraft: nextName,
        identityMediaMenuOpen: false,
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...current,
            avatarInitials: nextAvatar,
            email: nextEmail,
            name: nextName,
          },
        },
        toasts: appendToast($.model.toasts, seq, toastMessage, "success"),
      });

      if (isLiveMutating($.model) && (nameChanged || emailChanged)) {
        return next.run(
          UpdateAccountProfileCommand.make({
            emailChanged,
            name: nextName,
            newEmail: nextEmail,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    SavedAdAccountCaps: ($, { accountId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const account = workspace.adAccounts.find((item) => item.id === accountId);
      if (account === undefined) {
        return $.model;
      }

      const seq = $.model.nextSeq;
      const dailyRaw = Number(
        $.model.adDailyCapDrafts[accountId] ??
          String(Math.round(account.dailyBudgetCapCents / 100)),
      );
      const monthlyRaw = Number(
        $.model.adMonthlyCeilingDrafts[accountId] ??
          String(Math.round(account.monthlySpendCeilingCents / 100)),
      );
      const dailyBudgetCapCents =
        Number.isFinite(dailyRaw) && dailyRaw >= 0 ? Math.round(dailyRaw * 100) : 0;
      const monthlySpendCeilingCents =
        Number.isFinite(monthlyRaw) && monthlyRaw >= 0 ? Math.round(monthlyRaw * 100) : 0;

      if (dailyBudgetCapCents > monthlySpendCeilingCents) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Daily cap cannot exceed monthly ceiling",
            "warning",
          ),
        });
      }

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          adAccounts: ws.adAccounts.map((item) =>
            item.id === accountId
              ? { ...item, dailyBudgetCapCents, monthlySpendCeilingCents }
              : item,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "Ad spend caps updated", "success"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          ConfigureAdAccountWritesCommand.make({
            adAccountId: accountId,
            dailyBudgetCapCents,
            enableWrites: account.status === "writesApproved",
            monthlySpendCeilingCents,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    SavedByoXApp: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const clientId = $.model.byoXClientIdDraft.trim();
      const clientSecret = $.model.byoXClientSecretDraft.trim();
      if (clientId.length < 4 || clientSecret.length < 8) {
        return $.model;
      }

      if (isLiveMutating($.model)) {
        return $.evolve({}).run(
          SaveByoXAppCommand.make({
            clientId,
            clientSecret,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.ByoXAppUpdatedRemote({
                clientId: res.ok ? (res.data.clientId ?? clientId) : null,
                configured: res.ok ? res.data.configured : false,
                error: res.ok ? null : res.error,
                ok: res.ok,
              }),
            ),
          ),
        );
      }

      const seq = $.model.nextSeq;

      return $.evolve({
        byoXClientSecretDraft: "",
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          byoXAppClientId: clientId,
          byoXAppConfigured: true,
        })),
        toasts: appendToast($.model.toasts, seq, "BYO X App credentials saved", "success"),
      });
    },

    SavedComposerPost: ($, { status }) => {
      const draft = $.model.composerDraft;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const xLinkPostsBlockedOnCloud = isXLinkPostBlocked({
        billingEnabled: $.model.serverBillingEnabled ?? workspace.planTier !== "selfHosted",
        tier: workspace.planTier,
        xBillingMode: workspace.xBillingMode,
      });

      if (status !== "draft") {
        const evaluation = evaluateComposerDraft(
          draft,
          workspace.mediaAssets,
          xLinkPostsBlockedOnCloud,
          workspace.connections,
        );

        if (evaluation.hasBlockingIssues) {
          const seq = $.model.nextSeq;

          return $.evolve({
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              evaluation.xLinkBlocked && xLinkPostsBlockedOnCloud
                ? "X link posts are blocked on Peal Cloud"
                : "Resolve validation checks before scheduling",
              "danger",
            ),
          });
        }
      }

      if (isLiveMutating($.model)) {
        let rpcMode: "draft" | "review" | "schedule" = "draft";
        if (status === "inReview") {
          rpcMode = "review";
        } else if (status === "scheduled") {
          rpcMode = "schedule";
        }

        return $.evolve({ composerSavedNotice: null }).run(
          SavePostCommand.make({
            connections: [...workspace.connections],
            dayOfWeek: draft.dayOfWeek,
            editingPostId: draft.editingPostId,
            instagramFormat: draft.instagramFormat,
            mediaIds: [...draft.mediaIds],
            mode: rpcMode,
            platforms: [...draft.platforms],
            scheduledAtLabel: draft.scheduledAtLabel,
            text: draft.text,
            threadFollowUp: draft.threadFollowUp,
            tiktokMode: draft.tiktokMode,
            timeZone: workspace.timezone,
            workspaceId: workspace.id,
            xOverrideText: draft.xOverrideText,
            xThreadFollowUpOverride: draft.xThreadFollowUpOverride ?? null,
          }).pipe(
            Command.map((res) =>
              AppMessage.PostSavedRemote({
                draft,
                error: res.ok ? null : res.error,
                ok: res.ok,
                postId: res.ok ? res.data.postId : "",
                status,
              }),
            ),
          ),
        );
      }

      const seq = $.model.nextSeq;
      const postId = draft.editingPostId ?? `post_custom_${String(seq)}`;
      const existingPost = workspace.posts.find((item) => item.id === postId);

      // Preserve existing metadata (`linkedAdCampaignId`, `liveVerified`, `liveVerifiedNote`, `sortOrder`) on edit!
      const nextPost: SamplePost = {
        dayOfWeek: draft.dayOfWeek,
        draftPreservedOnFailure: false,
        failureReason: null,
        firstComment: draft.firstComment,
        id: postId,
        instagramFormat: draft.instagramFormat,
        linkedAdCampaignId: existingPost?.linkedAdCampaignId ?? null,
        liveVerified: existingPost?.liveVerified ?? false,
        liveVerifiedNote: existingPost?.liveVerifiedNote ?? null,
        mediaIds: [...draft.mediaIds],
        platforms: [...draft.platforms],
        scheduledAtLabel: draft.scheduledAtLabel,
        sortOrder: existingPost?.sortOrder ?? 202612181000 + seq,
        status,
        text: draft.text,
        threadFollowUp: draft.threadFollowUp,
        tiktokMode: draft.tiktokMode,
        title: draft.title.trim().length > 0 ? draft.title.trim() : "Untitled post",
        xOverrideText: draft.xOverrideText,
        ...(draft.xThreadFollowUpOverride !== undefined && draft.xThreadFollowUpOverride !== null
          ? { xThreadFollowUpOverride: draft.xThreadFollowUpOverride }
          : {}),
      };

      if (status === "scheduled") {
        captureAppEvent("post_scheduled", {
          platformCount: draft.platforms.length,
          status,
        });
      }

      const nextSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => {
        const exists = ws.posts.some((item) => item.id === postId);
        const posts = exists
          ? ws.posts.map((item) => (item.id === postId ? nextPost : item))
          : [nextPost, ...ws.posts];

        return { ...ws, posts };
      });

      const savedStatusLabel: Readonly<Record<"draft" | "inReview" | "scheduled", string>> = {
        draft: "Draft saved",
        inReview: "Sent for client review",
        scheduled: "Post scheduled",
      };
      const statusPhrase = savedStatusLabel[status];

      const nextState = $.evolve({
        composerDraft: { ...draft, editingPostId: postId },
        composerSavedNotice: `${statusPhrase}: "${nextPost.title}".`,
        nextSeq: seq + 1,
        snapshot: nextSnapshot,
        toasts: appendToast($.model.toasts, seq, statusPhrase, "success", nextPost.title),
      });

      return $.model.route._tag === "PublishNew"
        ? nextState.run(
            AppNavigation.PublishPost.replace({
              params: { postId, workspace: workspace.slug },
            }).pipe(Command.asNoop),
          )
        : nextState;
    },

    SavedSamlConfig: ($) => {
      const url = $.model.samlMetadataUrlDraft.trim();
      const domain = $.model.samlDomainDraft.trim().toLowerCase();
      const entryPoint = $.model.samlEntryPointDraft.trim();
      const issuer = $.model.samlIssuerDraft.trim();
      const certificate = $.model.samlCertificateDraft.trim();
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        return $.evolve({ nextSeq: seq + 1 }).run(
          SaveSamlConfigCommand.make({
            certificate,
            domain,
            enabled: workspace.samlSso.enabled,
            entityId: workspace.samlSso.entityId,
            entryPoint,
            issuer,
            metadataUrl: url,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.EnterpriseStateHydrated({
                authoritative: true,
                error: res.ok ? null : res.error,
                notice: res.ok ? (res.registrationWarning ?? "SAML SSO configuration saved") : null,
                state: res.state,
                workspaceId: workspace.id,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        samlMetadataUrlDraft: url,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          samlSso: {
            ...ws.samlSso,
            certificate,
            domain,
            entryPoint,
            issuer,
            metadataUrl: url,
          },
        })),
        toasts: appendToast($.model.toasts, seq, "SAML SSO configuration saved", "success"),
      });
    },

    SavedWorkspaceIdentity: ($) => {
      const current = activeWorkspaceOf($.model.snapshot);
      const trimmedName = $.model.wsNameDraft.trim();
      const cleanedSlug = sanitizeSlug($.model.wsSlugDraft);
      const nextName = trimmedName.length > 0 ? trimmedName : current.name;
      const nextSlug = cleanedSlug.length > 0 ? cleanedSlug : current.slug;
      const nextLogoColor = $.model.wsLogoColorDraft;
      const nameChanged = nextName !== current.name;
      const slugChanged = nextSlug !== current.slug;
      const logoChanged = nextLogoColor !== current.logoColor;

      if (!nameChanged && !slugChanged && !logoChanged) {
        return $.model;
      }

      const seq = $.model.nextSeq;
      let toastMessage = "Workspace settings updated";

      if (nameChanged && !slugChanged && !logoChanged) {
        toastMessage = "Workspace name updated";
      } else if (slugChanged && !nameChanged && !logoChanged) {
        toastMessage = `Workspace URL updated to /${nextSlug}`;
      } else if (logoChanged && !nameChanged && !slugChanged) {
        toastMessage = "Workspace logo updated";
      }

      const nextSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        logoColor: nextLogoColor,
        logoInitials: nameChanged ? initialsOf(nextName) : ws.logoInitials,
        name: nextName,
        slug: nextSlug,
      }));
      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnapshot.account.id ?? "", activeWorkspaceOf(nextSnapshot));
      }

      const nextState = $.evolve({
        identityMediaMenuOpen: false,
        nextSeq: seq + 1,
        snapshot: nextSnapshot,
        toasts: appendToast($.model.toasts, seq, toastMessage, "success"),
        wsNameDraft: nextName,
        wsSlugDraft: nextSlug,
      });

      const commands = [];
      if (slugChanged) {
        commands.push(
          AppNavigation.SettingsGeneral.replace({ params: { workspace: nextSlug } }).pipe(
            Command.asNoop,
          ),
        );
      }

      if (isLiveMutating($.model) && nameChanged) {
        commands.push(
          RenameWorkspaceCommand.make({
            name: nextName,
            timeZone: current.timezone,
            workspaceId: current.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return commands.length > 0 ? nextState.run(...commands) : nextState;
    },

    SavedWorkspaceTimezone: ($) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          timezone: $.model.wsTimezoneDraft,
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Timezone updated to ${$.model.wsTimezoneDraft}`,
          "success",
        ),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          RenameWorkspaceCommand.make({
            name: workspace.name,
            timeZone: $.model.wsTimezoneDraft,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    ScimTokenRotatedRemote: ($, { error, ok, token, tokenPrefix }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not rotate SCIM token",
            "danger",
            error ?? "Server rejected SCIM token rotation.",
          ),
        });
      }

      return $.evolve({
        activeModal: "tokenReveal" as const,
        copiedFieldId: null,
        nextSeq: seq + 1,
        revealTokenLabel: "SCIM bearer token",
        revealTokenValue: token,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          scim: { ...ws.scim, enabled: true, tokenPrefix },
        })),
        toasts: appendToast($.model.toasts, seq, "SCIM bearer token rotated", "success"),
      });
    },

    SelectedApiKeyPreset: ($, { preset }) =>
      $.evolve({
        apiKeyPreset: preset,
        apiKeyScopes: [...scopesForPreset(preset)],
      }),

    SelectedIdentityMediaFile: ($, { filename, scope }) => {
      const cleanName = filename.trim();

      if (cleanName.length === 0) {
        return $.evolve({ identityMediaMenuOpen: false });
      }

      const seq = $.model.nextSeq;
      const label = scope === "workspace" ? "Workspace logo" : "Account avatar";

      return $.evolve({
        identityMediaMenuOpen: false,
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, `${label} image selected`, "success", cleanName),
      });
    },

    SelectedOnboardingRole: ($, { role }) => {
      saveOnboardingRole(role);

      // In live authenticated mode with 0 workspaces, create the real workspace on the server!
      if (isLiveMutating($.model) && $.model.snapshot.workspaces.length === 0) {
        const acct = $.model.snapshot.account;
        const customName = $.model.onboardingWorkspaceName.trim();
        let defaultName: string;
        if (customName.length > 0) {
          defaultName = customName;
        } else if (role === "agency") {
          defaultName = `${acct.name || "Agency"} Studio`;
        } else {
          defaultName = `${acct.name || "Creator"} Workspace`;
        }
        const slug = sanitizeSlug(defaultName) || `workspace-${String($.model.nextSeq)}`;

        return $.evolve({ modalSubmitting: true, onboardingRole: role }).run(
          BootstrapWorkspaceCommand.make({
            name: defaultName,
            slug,
            timeZone: "UTC",
            userEmail: acct.email,
            userId: acct.id ?? "",
            userName: acct.name,
            userTwoFactorEnabled: acct.mfaEnabled,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteWorkspaceBootstrapped({
                error: res.error,
                ok: res.ok,
                workspace: res.workspace,
              }),
            ),
          ),
        );
      }

      const targetWorkspace =
        role === "creator"
          ? (findWorkspaceBySlug($.model.snapshot, "personal") ??
            activeWorkspaceOf($.model.snapshot))
          : (findWorkspaceBySlug($.model.snapshot, "northstar") ??
            activeWorkspaceOf($.model.snapshot));
      saveDefaultWorkspaceSlug(targetWorkspace.slug);

      return $.evolve({
        acctDefaultWorkspaceDraft: targetWorkspace.slug,
        onboardingRole: role,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            defaultWorkspaceSlug: targetWorkspace.slug,
          },
          activeWorkspaceId: targetWorkspace.id,
        },
        welcomeHelpOpen: false,
        ...syncDraftsForWorkspace(targetWorkspace),
      }).run(
        AppNavigation.Publish.push({
          params: { workspace: targetWorkspace.slug },
          search: { view: "list" },
        }).pipe(Command.asNoop),
      );
    },

    SelectedWorkspace: ($, { workspaceId }) => {
      captureAppEvent("workspace_switched", { workspaceId });
      const target =
        $.model.snapshot.workspaces.find((ws) => ws.id === workspaceId) ??
        activeWorkspaceOf($.model.snapshot);
      if (!$.model.isDemoMode) {
        setActiveBackendWorkspaceId(target.id);
        if ($.model.snapshot.account.id) {
          savePersistedSessionScope($.model.snapshot.account.id, target.id);
        }
        groupAppWorkspace(target.id, { name: target.name, planTier: target.planTier });
      }

      const navCmd = AppNavigation.Publish.push({
        params: { workspace: target.slug },
        search: { view: $.model.publishViewMode },
      }).pipe(Command.asNoop);
      const next = $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        composerSavedNotice: null,
        openFilterBarMenu: null,
        openRowMenuId: null,
        snapshot: { ...$.model.snapshot, activeWorkspaceId: target.id },
        workspaceMenuOpen: false,
        ...syncDraftsForWorkspace(target),
      });

      return isLiveMutating($.model)
        ? next.run(navCmd, makeHydrateWorkspaceCmd($.model, target))
        : next.run(navCmd);
    },

    SentTestWebhook: ($, { webhookId }) => {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          webhooks: ws.webhooks.map((hook) =>
            hook.id === webhookId
              ? { ...hook, lastDeliveryStatus: "200 OK · 98ms (test event verified)" }
              : hook,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "Test webhook delivered (200 OK)", "success"),
      });
    },

    SignedOut: ($) => {
      const userId = $.model.snapshot.account.id ?? "";
      if (userId.length > 0) {
        clearUserPersistence(userId);
      }
      clearPersistedSessionScope();
      setActiveBackendWorkspaceId("");
      saveOnboardingRole(null);
      resetPostHogOnSignOut();

      const liveBrowser = isLiveBrowserSession();
      const next = $.evolve({
        acctMfaPasswordDraft: "",
        activeModal: "none" as const,
        authEmail: "",
        authError: null,
        authNotice: null,
        authPassword: "",
        authStatus: "unauthenticated" as const,
        authTwoFactorCode: "",
        authTwoFactorRequired: false,
        blueskyAppPassword: "",
        byoXClientIdDraft: "",
        byoXClientSecretDraft: "",
        deleteAccountPassword: "",
        isDemoMode: false,
        onboardingRole: null,
        pendingMfaBackupCodes: [],
        pendingMfaTotpUri: "",
        recoveryCodes: [],
        revealTokenValue: "",
        samlCertificateDraft: "",
        ...(liveBrowser ? { snapshot: makeEmptyWorkspaceSnapshot() } : {}),
        twoFactorSetupCode: "",
        twoFactorSetupError: null,
        userMenuOpen: false,
        workspaceMenuOpen: false,
      });
      const navCmd = (
        liveBrowser ? AppNavigation.Login.replace() : AppNavigation.OnboardingWelcome.push()
      ).pipe(Command.asNoop);

      return liveBrowser
        ? next.run(SignOutSessionCommand.make().pipe(Command.asNoop), navCmd)
        : next.run(navCmd);
    },

    StartedAdOAuth: ($, { network }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      if (!isLiveMutating($.model)) {
        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            `${network === "meta" ? "Meta" : "Google"} Ads OAuth connects in live mode`,
            "info",
          ),
        });
      }

      return $.evolve({}).run(
        StartAdOAuthCommand.make({
          network,
          returnTo: appUrl(`/${workspace.slug}/ads?connected=${network}`),
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? `Redirecting to ${network} Ads OAuth…` : null,
            }),
          ),
        ),
      );
    },

    StartedSocialAuth: ($, { provider }) => {
      if ($.model.authSubmitting) {
        return $.model;
      }

      const redirectTarget =
        $.model.route._tag === "Login" || $.model.route._tag === "Signup"
          ? ($.model.route.search.redirect ?? "/")
          : "/";

      return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
        StartSocialAuthCommand.make({
          callbackPath: redirectTarget,
          ...($.model.pendingOAuthQuery.length > 0
            ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
            : {}),
          provider,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    },

    SteppedCalendarPeriod: ($, { delta }) =>
      $.evolve({
        calendarPeriodOffset: delta === 0 ? 0 : $.model.calendarPeriodOffset + delta,
      }),

    SubmittedBlueskyConnect: ($) => {
      const identifier = $.model.blueskyIdentifier.trim();
      const appPassword = $.model.blueskyAppPassword.trim();
      if (identifier.length === 0 || appPassword.length === 0 || $.model.modalSubmitting) {
        return $.model;
      }

      const workspace = activeWorkspaceOf($.model.snapshot);
      if (isLiveMutating($.model)) {
        return $.evolve({ modalSubmitting: true }).run(
          ConnectBlueskyCommand.make({
            appPassword,
            identifier,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok
                  ? `Connected Bluesky account ${res.account?.handle ?? identifier}`
                  : null,
              }),
            ),
          ),
        );
      }

      const seq = $.model.nextSeq;

      return $.evolve({
        activeModal: "none" as const,
        blueskyAppPassword: "",
        blueskyIdentifier: "",
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          connections: [
            ...ws.connections,
            {
              expiresInDays: null,
              handle: identifier.startsWith("@") ? identifier : `@${identifier}`,
              health: "connected" as const,
              id: `conn_bluesky_${String(seq)}`,
              name: identifier,
              platform: "bluesky",
              xAnalyticsOptIn: false,
            },
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `Connected Bluesky (${identifier})`, "success"),
      });
    },

    SubmittedEmailAuth: ($) => {
      if ($.model.authSubmitting) {
        return $.model;
      }

      const mode = $.model.route._tag === "Signup" ? "signup" : "login";

      return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
        SubmitEmailAuthCommand.make({
          email: $.model.authEmail.trim(),
          mode,
          name: $.model.authName.trim(),
          password: $.model.authPassword,
          ...($.model.pendingOAuthQuery.length > 0
            ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
            : {}),
        }).pipe(
          Command.map((res) =>
            AppMessage.EmailAuthCompleted({
              authenticated: res.bundle?.session?.authenticated === true,
              billingEnabled: res.bundle?.billingEnabled ?? null,
              email: res.bundle?.session?.user?.email ?? null,
              error: res.error,
              githubEnabled: res.bundle?.runtimeConfig?.providers.github === true,
              googleEnabled: res.bundle?.runtimeConfig?.providers.google === true,
              name: res.bundle?.session?.user?.name ?? null,
              oauthProviders: res.bundle?.oauthProviders ?? null,
              ok: res.ok,
              redirected: res.redirected,
              requiresEmailVerification: res.requiresEmailVerification,
              sessions: [...(res.bundle?.sessions ?? [])],
              twoFactorEnabled: res.bundle?.session?.user?.twoFactorEnabled === true,
              twoFactorRequired: res.twoFactorRequired,
              userId: res.bundle?.session?.user?.id ?? null,
              workspaces: [...(res.bundle?.workspaces ?? [])],
            }),
          ),
        ),
      );
    },

    SubmittedOAuthConsent: ($, { accept }) => {
      if ($.model.authSubmitting) {
        return $.model;
      }

      const oauthQuery =
        (globalThis.window?.location?.search?.slice(1) ?? "") ||
        ($.model.route._tag === "OAuthConsent"
          ? new URLSearchParams(
              Object.entries($.model.route.search).flatMap(([k, v]) =>
                v !== undefined ? [[k, v] as [string, string]] : [],
              ),
            ).toString()
          : "");

      return $.evolve({ authError: null, authSubmitting: true }).run(
        SubmitOAuthConsentCommand.make({ accept, oauthQuery }).pipe(
          Command.map((res) => AppMessage.OAuthConsentCompleted(res)),
        ),
      );
    },

    SubmittedSamlSso: ($) => {
      if ($.model.authSubmitting) {
        return $.model;
      }

      return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
        SubmitSamlSsoCommand.make({
          domain: $.model.authSamlDomain.trim().toLowerCase(),
          ...($.model.pendingOAuthQuery.length > 0
            ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
            : {}),
        }).pipe(
          Command.map((res) => AppMessage.SamlSsoCompleted({ error: res.error, ok: res.ok })),
        ),
      );
    },

    SubmittedTwoFactor: ($) => {
      if ($.model.authSubmitting) {
        return $.model;
      }

      return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
        VerifyTwoFactorCommand.make({
          code: $.model.authTwoFactorCode.trim(),
          ...($.model.pendingOAuthQuery.length > 0
            ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
            : {}),
          useBackupCode: $.model.authTwoFactorUseBackup,
        }).pipe(
          Command.map((res) =>
            AppMessage.EmailAuthCompleted({
              authenticated: res.bundle?.session?.authenticated === true,
              billingEnabled: res.bundle?.billingEnabled ?? null,
              email: res.bundle?.session?.user?.email ?? null,
              error: res.error,
              githubEnabled: res.bundle?.runtimeConfig?.providers.github === true,
              googleEnabled: res.bundle?.runtimeConfig?.providers.google === true,
              name: res.bundle?.session?.user?.name ?? null,
              oauthProviders: res.bundle?.oauthProviders ?? null,
              ok: res.ok,
              redirected: res.redirected,
              requiresEmailVerification: false,
              sessions: [...(res.bundle?.sessions ?? [])],
              twoFactorEnabled: res.bundle?.session?.user?.twoFactorEnabled === true,
              twoFactorRequired: false,
              userId: res.bundle?.session?.user?.id ?? null,
              workspaces: [...(res.bundle?.workspaces ?? [])],
            }),
          ),
        ),
      );
    },

    SwitchedWelcomeAccount: ($) => {
      if (isLiveMutating($.model)) {
        clearPersistedSessionScope();
        setActiveBackendWorkspaceId("");
        resetPostHogOnSignOut();

        return $.evolve({
          authStatus: "unauthenticated" as const,
          snapshot: makeEmptyWorkspaceSnapshot(),
          welcomeSwitchNotice: true,
        }).run(
          SignOutSessionCommand.make().pipe(Command.asNoop),
          AppNavigation.Login.replace().pipe(Command.asNoop),
        );
      }

      return $.evolve({ welcomeSwitchNotice: true });
    },

    ToggledAccountMfa: ($, { enabled }) => {
      const seq = $.model.nextSeq;

      if (isLiveMutating($.model)) {
        const password = $.model.acctMfaPasswordDraft;
        if (password.length === 0) {
          return $.evolve({
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              "Enter your current password above to change MFA",
              "warning",
            ),
          });
        }

        return $.evolve({ nextSeq: seq + 1 }).run(
          ToggleAccountTwoFactorCommand.make({ enable: enabled, password }).pipe(
            Command.map((res) =>
              AppMessage.RemoteMfaToggleCompleted({
                backupCodes: [...res.backupCodes],
                enabled: res.enabled,
                error: res.error,
                ok: res.ok,
                pendingVerification: res.pendingVerification,
                totpUri: res.totpUri,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: { ...$.model.snapshot.account, mfaEnabled: enabled },
        },
        toasts: appendToast(
          $.model.toasts,
          seq,
          enabled ? "Authenticator app MFA enabled" : "Authenticator app MFA disabled",
          "info",
        ),
      });
    },

    ToggledAccountNotification: ($, { enabled, key }) => {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: {
            ...$.model.snapshot.account,
            notifications: {
              ...$.model.snapshot.account.notifications,
              [key]: enabled,
            },
          },
        },
        toasts: appendToast($.model.toasts, seq, "Notification preferences updated", "success"),
      });
    },

    ToggledAccountOAuthProvider: ($, { provider }) => {
      const acct = $.model.snapshot.account;
      const connectedCount = (acct.googleConnected ? 1 : 0) + (acct.githubConnected ? 1 : 0);
      const seq = $.model.nextSeq;

      if (isLiveMutating($.model)) {
        const providerConfigured =
          provider === "google" ? $.model.googleAuthEnabled : $.model.githubAuthEnabled;
        if (!providerConfigured) {
          return $.evolve({
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              `${provider === "google" ? "Google" : "GitHub"} OAuth is not configured on this server`,
              "info",
            ),
          });
        }

        return $.evolve({}).run(
          StartSocialAuthCommand.make({
            callbackPath: "/account/settings/security",
            provider,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      if (provider === "google") {
        if (acct.googleConnected && connectedCount <= 1) {
          return $.model;
        }

        const nextConnected = !acct.googleConnected;

        return $.evolve({
          nextSeq: seq + 1,
          snapshot: {
            ...$.model.snapshot,
            account: { ...acct, googleConnected: nextConnected },
          },
          toasts: appendToast(
            $.model.toasts,
            seq,
            nextConnected ? "Google OAuth connected" : "Google OAuth disconnected",
            "info",
          ),
        });
      }

      if (acct.githubConnected && connectedCount <= 1) {
        return $.model;
      }

      const nextConnected = !acct.githubConnected;

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: {
          ...$.model.snapshot,
          account: { ...acct, githubConnected: nextConnected },
        },
        toasts: appendToast(
          $.model.toasts,
          seq,
          nextConnected ? "GitHub OAuth connected" : "GitHub OAuth disconnected",
          "info",
        ),
      });
    },

    ToggledAdAccountWrites: ($, { accountId, enableWrites }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const account = workspace.adAccounts.find((item) => item.id === accountId);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          adAccounts: ws.adAccounts.map((item) =>
            item.id === accountId
              ? {
                  ...item,
                  status: enableWrites
                    ? ("writesApproved" as const)
                    : ("connectedReadOnly" as const),
                }
              : item,
          ),
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          enableWrites ? "Approved ad writes enabled" : "Ad account set to read-only",
          "info",
        ),
      });

      if (isLiveMutating($.model) && account !== undefined) {
        return next.run(
          ConfigureAdAccountWritesCommand.make({
            adAccountId: accountId,
            dailyBudgetCapCents: account.dailyBudgetCapCents,
            enableWrites,
            monthlySpendCeilingCents: account.monthlySpendCeilingCents,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    ToggledAnalyticsCsvPreview: ($) => $.evolve({ analyticsCsvOpen: !$.model.analyticsCsvOpen }),

    ToggledApiKeyScope: ($, { scope }) => {
      const exists = $.model.apiKeyScopes.includes(scope);
      const nextScopes = exists
        ? $.model.apiKeyScopes.filter((item) => item !== scope)
        : [...$.model.apiKeyScopes, scope];

      return $.evolve({ apiKeyScopes: nextScopes });
    },

    ToggledAuditDisplayProp: ($, { propId }) =>
      $.evolve({ auditDisplayProps: toggleDisplayProp($.model.auditDisplayProps, propId) }),

    ToggledCommandPalette: ($) =>
      $.evolve({
        activeFilterCategory: null,
        commandPaletteOpen: !$.model.commandPaletteOpen,
        commandQuery: "",
        filterPopoverQuery: "",
        identityMediaMenuOpen: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: false,
        workspaceMenuOpen: false,
      }),

    ToggledComposerMedia: ($, { mediaId }) => {
      const current = $.model.composerDraft.mediaIds;
      const nextMediaIds = current.includes(mediaId)
        ? current.filter((item) => item !== mediaId)
        : [...current, mediaId];

      return $.evolve({
        composerDraft: { ...$.model.composerDraft, mediaIds: nextMediaIds },
        composerSavedNotice: null,
      });
    },

    ToggledComposerPlatform: ($, { platform }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const current = $.model.composerDraft.platforms;
      const isSelected = current.includes(platform);

      // Guard unconnected platform toggle-on
      if (!isSelected && !workspace.connections.some((item) => item.platform === platform)) {
        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            `Connect ${platform} first in Settings → Connections`,
            "info",
          ),
        });
      }

      const nextPlatforms = isSelected
        ? current.filter((item) => item !== platform)
        : [...current, platform];

      return $.evolve({
        composerDraft: { ...$.model.composerDraft, platforms: nextPlatforms },
        composerSavedNotice: null,
      });
    },

    ToggledComposerXLinkCap: ($, { confirmed }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, xLinkCapConfirmed: confirmed },
      }),

    ToggledConnectionsDisplayProp: ($, { propId }) =>
      $.evolve({
        connectionsDisplayProps: toggleDisplayProp($.model.connectionsDisplayProps, propId),
      }),

    ToggledConnectionsOnlyExpiring: ($, { onlyExpiring }) =>
      $.evolve({ connectionsOnlyExpiring: onlyExpiring }),

    ToggledDevLogsDisplayProp: ($, { propId }) =>
      $.evolve({ devLogsDisplayProps: toggleDisplayProp($.model.devLogsDisplayProps, propId) }),

    ToggledDevLogsVolumeChart: ($, { show }) => $.evolve({ devLogsShowChart: show }),

    ToggledExpandedDevLog: ($, { logId }) =>
      $.evolve({ expandedDevLogId: $.model.expandedDevLogId === logId ? null : logId }),

    ToggledFilterBarMenu: ($, { menu }) =>
      $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
        identityMediaMenuOpen: false,
        openFilterBarMenu: $.model.openFilterBarMenu === menu ? null : menu,
        openRowMenuId: null,
      }),

    ToggledIdentityMediaMenu: ($) =>
      $.evolve({
        identityMediaMenuOpen: !$.model.identityMediaMenuOpen,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: false,
        workspaceMenuOpen: false,
      }),

    ToggledMcpSnippet: ($) => $.evolve({ mcpSnippetOpen: !$.model.mcpSnippetOpen }),

    ToggledMediaDisplayProp: ($, { propId }) =>
      $.evolve({ mediaDisplayProps: toggleDisplayProp($.model.mediaDisplayProps, propId) }),

    ToggledMembersDisplayProp: ($, { propId }) =>
      $.evolve({ membersDisplayProps: toggleDisplayProp($.model.membersDisplayProps, propId) }),

    ToggledMobileMenu: ($) => $.evolve({ mobileMenuOpen: !$.model.mobileMenuOpen }),

    ToggledPublishDisplayProp: ($, { propId }) =>
      $.evolve({ publishDisplayProps: toggleDisplayProp($.model.publishDisplayProps, propId) }),

    ToggledPublishShowPublished: ($, { show }) => $.evolve({ publishShowPublished: show }),

    ToggledRowMenu: ($, { rowId }) =>
      $.evolve({
        openFilterBarMenu: null,
        openRowMenuId: $.model.openRowMenuId === rowId ? null : rowId,
      }),

    ToggledSamlEnabled: ($, { enabled }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        return $.evolve({ nextSeq: seq + 1 }).run(
          SaveSamlConfigCommand.make({
            certificate:
              $.model.samlCertificateDraft.trim() || (workspace.samlSso.certificate ?? ""),
            domain: $.model.samlDomainDraft.trim().toLowerCase() || workspace.samlSso.domain,
            enabled,
            entityId: workspace.samlSso.entityId,
            entryPoint: $.model.samlEntryPointDraft.trim() || (workspace.samlSso.entryPoint ?? ""),
            issuer: $.model.samlIssuerDraft.trim() || (workspace.samlSso.issuer ?? ""),
            metadataUrl: $.model.samlMetadataUrlDraft.trim() || workspace.samlSso.metadataUrl,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.EnterpriseStateHydrated({
                authoritative: true,
                error: res.ok ? null : res.error,
                notice: res.ok
                  ? (res.registrationWarning ??
                    (enabled ? "SAML 2.0 SSO enabled" : "SAML 2.0 SSO disabled"))
                  : null,
                state: res.state,
                workspaceId: workspace.id,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          samlSso: { ...ws.samlSso, enabled },
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          enabled ? "SAML 2.0 SSO enabled" : "SAML 2.0 SSO disabled",
          "info",
        ),
      });
    },

    ToggledScimEnabled: ($, { enabled }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (isLiveMutating($.model)) {
        const scimSuccessNotice = enabled
          ? "SCIM directory sync enabled"
          : "SCIM directory sync paused";

        return $.evolve({ nextSeq: seq + 1 }).run(
          ToggleScimCommand.make({ enabled, workspaceId: workspace.id }).pipe(
            Command.map((res) =>
              AppMessage.EnterpriseStateHydrated({
                authoritative: true,
                error: res.ok ? null : res.error,
                notice: res.ok ? scimSuccessNotice : null,
                state: res.state,
                workspaceId: workspace.id,
              }),
            ),
          ),
        );
      }

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          scim: { ...ws.scim, enabled },
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          enabled ? "SCIM directory sync enabled" : "SCIM directory sync paused",
          "info",
        ),
      });
    },

    ToggledTheme: ($) => {
      const currentlyDark =
        $.model.theme === "dark" || ($.model.theme === "system" && $.model.systemDark);
      const nextTheme: PealThemeMode = currentlyDark ? "light" : "dark";
      const seq = $.model.nextSeq;

      saveThemePreference(nextTheme);
      syncDocumentThemeClass(nextTheme, $.model.systemDark);

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        nextSeq: seq + 1,
        theme: nextTheme,
        toasts: appendToast(
          $.model.toasts,
          seq,
          nextTheme === "dark" ? "Switched to dark mode" : "Switched to light mode",
          "info",
        ),
      });
    },

    ToggledTwoFactorBackupMode: ($) =>
      $.evolve({
        authError: null,
        authTwoFactorCode: "",
        authTwoFactorUseBackup: !$.model.authTwoFactorUseBackup,
      }),

    ToggledUserMenu: ($) =>
      $.evolve({
        identityMediaMenuOpen: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: !$.model.userMenuOpen,
        workspaceMenuOpen: false,
      }),

    ToggledWebhookActive: ($, { webhookId }) => {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          webhooks: ws.webhooks.map((hook) =>
            hook.id === webhookId ? { ...hook, active: !hook.active } : hook,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, "Webhook status updated", "info"),
      });
    },

    ToggledWebhookEvent: ($, { eventName }) => {
      const exists = $.model.newWebhookEvents.includes(eventName);
      const nextEvents = exists
        ? $.model.newWebhookEvents.filter((item) => item !== eventName)
        : [...$.model.newWebhookEvents, eventName];

      return $.evolve({ newWebhookEvents: nextEvents });
    },

    ToggledWelcomeHelp: ($) => $.evolve({ welcomeHelpOpen: !$.model.welcomeHelpOpen }),

    ToggledWorkspaceMenu: ($) =>
      $.evolve({
        identityMediaMenuOpen: false,
        openFilterBarMenu: null,
        openRowMenuId: null,
        userMenuOpen: false,
        workspaceMenuOpen: !$.model.workspaceMenuOpen,
      }),

    ToggledXAnalyticsOptIn: ($, { connectionId, enabled }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          connections: ws.connections.map((connection) =>
            connection.id === connectionId
              ? { ...connection, xAnalyticsOptIn: enabled }
              : connection,
          ),
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          enabled ? "X analytics opt-in enabled" : "X analytics opt-in paused",
          "info",
        ),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          SetXAnalyticsOptInCommand.make({
            enabled,
            socialAccountId: connectionId,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    UpdatedMediaAltText: ($, { altText, assetId }) => {
      const nextSnap = updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        mediaAssets: workspace.mediaAssets.map((asset) =>
          asset.id === assetId ? { ...asset, altText } : asset,
        ),
      }));

      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
      }

      return $.evolve({
        snapshot: nextSnap,
      });
    },

    UpdatedMemberRole: ($, { memberId, role }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);
      const target = workspace.members.find((item) => item.id === memberId);
      const ownerCount = workspace.members.filter((item) => item.role === "owner").length;

      // Guard sole-owner demotion both client-side and server-side!
      if (target?.role === "owner" && ownerCount <= 1 && role !== "owner") {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "At least one workspace owner is required",
            "warning",
          ),
        });
      }

      const next = $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          members: ws.members.map((member) =>
            member.id === memberId ? { ...member, role } : member,
          ),
        })),
        toasts: appendToast($.model.toasts, seq, `Updated member role to ${role}`, "success"),
      });

      if (isLiveMutating($.model)) {
        return next.run(
          ChangeMemberRoleCommand.make({
            role,
            userId: memberId,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: null,
              }),
            ),
          ),
        );
      }

      return next;
    },

    VerifiedSamlDomain: ($) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      if (!isLiveMutating($.model)) {
        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
            ...ws,
            samlSso: { ...ws.samlSso, domainVerified: true },
          })),
          toasts: appendToast($.model.toasts, seq, "SAML domain verified (demo)", "success"),
        });
      }

      return $.evolve({ samlVerifyingDomain: true }).run(
        VerifySamlDomainCommand.make({ workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            AppMessage.SamlDomainVerifiedRemote({
              error: res.error,
              reason: res.reason,
              state: res.state,
              verified: res.verified,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    },

    WebhookRotatedRemote: ($, { error, newEndpointId, ok, oldEndpointId, secret }) => {
      const seq = $.model.nextSeq;
      if (!ok || newEndpointId.length === 0) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not rotate webhook secret",
            "danger",
            error ?? "Server rejected webhook secret rotation.",
          ),
        });
      }

      const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        webhooks: ws.webhooks.map((hook) =>
          hook.id === oldEndpointId ? { ...hook, id: newEndpointId, signingSecret: secret } : hook,
        ),
      }));

      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
      }

      return $.evolve({
        activeModal: "tokenReveal" as const,
        copiedFieldId: null,
        nextSeq: seq + 1,
        openRowMenuId: null,
        revealTokenLabel: "Webhook signing secret",
        revealTokenValue: secret,
        snapshot: nextSnap,
        toasts: appendToast($.model.toasts, seq, "Webhook signing secret rotated", "success"),
      });
    },

    WorkspaceErasedRemote: ($, { error, ok, workspaceId }) => {
      const seq = $.model.nextSeq;
      if (!ok) {
        return $.evolve({
          modalSubmitting: false,
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Could not erase workspace",
            "danger",
            error ?? "Server rejected workspace erasure.",
          ),
        });
      }

      const userId = $.model.snapshot.account.id ?? "";
      if (userId.length > 0 && workspaceId.length > 0) {
        clearWorkspacePersistence(userId, workspaceId);
      }
      captureAppEvent("workspace_erased", { workspaceId });

      const remaining = $.model.snapshot.workspaces.filter((ws) => ws.id !== workspaceId);
      const nextWs = remaining[0];
      setActiveBackendWorkspaceId(nextWs?.id ?? "");
      if (userId.length > 0) {
        savePersistedSessionScope(userId, nextWs?.id ?? "");
      }
      saveDefaultWorkspaceSlug(nextWs?.slug ?? "");

      const nextSnap: WorkspaceSnapshot = {
        ...$.model.snapshot,
        activeWorkspaceId: nextWs?.id ?? "",
        workspaces: remaining,
      };

      return $.evolve({
        activeModal: "none" as const,
        deleteWorkspacePhrase: "",
        deleteWorkspaceSlugConfirm: "",
        erasureCompleted: true,
        modalSubmitting: false,
        nextSeq: seq + 1,
        snapshot: nextSnap,
        toasts: appendToast($.model.toasts, seq, "Workspace erased", "warning"),
      }).run(
        (nextWs !== undefined
          ? AppNavigation.Publish.replace({ params: { workspace: nextWs.slug } })
          : AppNavigation.OnboardingWelcome.replace()
        ).pipe(Command.asNoop),
      );
    },

    WorkspaceHydratedRemote: ($, { workspace }) => {
      const activeId = activeWorkspaceOf($.model.snapshot).id;
      const userId = $.model.snapshot.account.id ?? "";
      const existing = $.model.snapshot.workspaces.find((ws) => ws.id === workspace.id);
      const merged = mergeHydratedWorkspace(userId, existing, workspace);

      return $.evolve({
        ...(merged.id === activeId ? syncDraftsForWorkspace(merged) : {}),
        snapshot: {
          ...$.model.snapshot,
          workspaces: $.model.snapshot.workspaces.map((ws) => (ws.id === merged.id ? merged : ws)),
        },
      });
    },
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
          onConnectAdNetwork: (network) => AppMessage.ConnectedClientAdNetwork({ network }),
          onConnectPlatform: (platform) => AppMessage.ConnectedClientPlatform({ platform }),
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
        onConnectPlatform: (platform) => AppMessage.ConnectedClientPlatform({ platform }),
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
