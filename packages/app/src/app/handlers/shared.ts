import { AdNetwork } from "@peal/shared/Ads";
import { MediaType, SocialPlatform } from "@peal/shared/Platforms";
import { PlanTier, XBillingMode } from "@peal/shared/Pricing";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Component } from "effect/ui";
import { Command, UiSchema } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import type {
  OAuthProvidersStatus,
  PublicConnectLinkPayload,
  PublicReviewBatchPayload,
} from "../../api/PealBackendClient.ts";
import {
  isLiveBrowserSession,
  LinkedInLoginKind,
  OAuthConsentDetailsSchema,
  OAuthGrantRemoteSchema,
  OAuthProvidersResponseSchema as OAuthProvidersModelSchema,
  setActiveBackendWorkspaceId,
  ThreadsPlaceSchema,
  TikTokCreatorInfoSchema,
} from "../../api/PealBackendClient.ts";
import { ComposerDraft, makeDefaultComposerDraft } from "../../features/composer/ComposerView.ts";
import {
  flushPendingWorkspaceMediaLocalMeta,
  readWorkspaceLocalMeta,
  readWorkspaceLogoColorLocalMeta,
  readWorkspaceMediaLocalMeta,
  readWorkspacePostsLocalMeta,
  savePersistedSessionScope,
  saveWorkspaceLocalMeta,
  saveWorkspaceLogoColorLocalMeta,
  saveWorkspaceMediaLocalMeta,
  saveWorkspacePostsLocalMeta,
  scheduleWorkspaceMediaLocalMeta,
} from "../../persistence/AppPersistence.ts";
import { AppRoute } from "../../routes.ts";
import {
  ReviewPart,
  ReviewTarget,
  toReviewPart,
  toReviewTarget,
} from "../../state/ReviewContent.ts";
import { resolveTargetAccountsForPlatform } from "../../state/TargetAccounts.ts";
import type {
  SampleMediaAsset,
  SamplePost,
  SampleTeamMember,
  SampleWorkspace,
  WorkspaceSnapshotQuery,
} from "../../state/WorkspaceData.ts";
import {
  activeConnections,
  ComposerThreadsOptions,
  ComposerTikTokOptions,
  ComposerYouTubeOptions,
  makeEmptyWorkspaceSnapshot,
  PostStatus,
  SampleReviewDecision,
  SampleUserSession,
  SampleWorkspace as SampleWorkspaceSchema,
  TargetFirstComment,
  WorkspaceHydrationRefresh,
  WorkspaceHydrationSection,
  WorkspaceSnapshot,
} from "../../state/WorkspaceData.ts";
import { AnalyticsConsent } from "../../telemetry/AnalyticsConsent.ts";
import { groupAppWorkspace } from "../../telemetry/PostHogClient.ts";
import {
  HydrateWorkspaceCommand,
  LoadBrowserSessionCommand,
  LoadPublicReviewCommand,
  LoadTikTokCreatorInfoCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  billingFlagsOf,
  derivePostTitle,
  isDemoRoute,
  isFilterableRoute,
  isSafeRelativeRedirect,
  isStandaloneRoute,
  modalClosePatch,
  overlayClosePatch,
} from "../AppHelpers.ts";
import { formatDateTimeInZone, resolveTimeZoneName } from "../ScheduleTime.ts";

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
  "keepAccounts",
  "withdrawContract",
  "recoveryCodes",
  "twoFactorSetup",
]);

const ToastItemSchema = Schema.Struct({
  description: Schema.optional(Schema.String),
  id: Schema.String,
  title: Schema.String,
  tone: Schema.Literals(["success", "info", "warning", "danger"]),
});

const NormalizedPublicReviewMediaSchema = Schema.Struct({
  altText: Schema.optional(Schema.String),
  contentType: Schema.optional(Schema.String),
  dimensions: Schema.optional(Schema.String),
  fileName: Schema.optional(Schema.String),
  id: Schema.String,
  publicUrl: Schema.optional(Schema.String),
});

const PublicReviewPostItemSchema = Schema.Struct({
  contentDigest: Schema.optional(Schema.String),
  firstComment: Schema.optional(Schema.String),
  id: Schema.String,
  media: Schema.optional(Schema.Array(NormalizedPublicReviewMediaSchema)),
  parts: Schema.optional(Schema.Array(ReviewPart)),
  platforms: Schema.Array(SocialPlatform),
  scheduledAt: Schema.optional(Schema.NullOr(Schema.String)),
  scheduledAtLabel: Schema.String,
  targetFirstComments: Schema.optional(Schema.Array(TargetFirstComment)),
  targetIdByKey: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  targets: Schema.optional(Schema.Array(ReviewTarget)),
  text: Schema.String,
  title: Schema.String,
  xOverrideParts: Schema.optional(Schema.Array(ReviewPart)),
  xOverrideText: Schema.optional(Schema.String),
  xReplyRemoved: Schema.optional(Schema.Boolean),
  xThreadFollowUpOverride: Schema.optional(Schema.String),
});

const PublicReviewStateSchema = Schema.Struct({
  decisions: Schema.Array(SampleReviewDecision),
  error: Schema.NullOr(Schema.String),
  loading: Schema.Boolean,
  posts: Schema.Array(PublicReviewPostItemSchema),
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

export const AppMessage = UiSchema.TaggedEnum({
  AcceptedInvitation: {},
  AccountDeletedRemote: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
  },
  AccountIdentitySavedRemote: {
    error: Schema.NullOr(Schema.String),
    nameSaved: Schema.Boolean,
    ok: Schema.Boolean,
    previousEmail: Schema.String,
    previousName: Schema.String,
  },
  AccountSessionsRevokeCompleted: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    previousSessions: Schema.Array(SampleUserSession),
  },
  AddedQueueSlot: {},
  ApiKeyCreatedRemote: {
    createdAt: Schema.String,
    error: Schema.NullOr(Schema.String),
    id: Schema.String,
    name: Schema.String,
    ok: Schema.Boolean,
    prefix: Schema.String,
    scopes: Schema.Array(Schema.String),
    secret: Schema.String,
    workspaceId: Schema.String,
  },
  ApprovedAdProposal: { proposalId: Schema.String },
  AttachedMediaToComposer: { assetId: Schema.String },
  BackedFilterCategory: {},
  ChangedConnectivity: { online: Schema.Boolean },
  BrowserSessionHydrated: {
    authenticated: Schema.Boolean,
    billingEnabled: Schema.NullOr(Schema.Boolean),
    email: Schema.NullOr(Schema.String),
    githubEnabled: Schema.Boolean,
    googleEnabled: Schema.Boolean,
    linkedProviders: Schema.optional(Schema.Array(Schema.String)),
    name: Schema.NullOr(Schema.String),
    oauthProviders: Schema.NullOr(OAuthProvidersModelSchema),
    sessionEpoch: Schema.Int,
    sessionError: Schema.optional(Schema.NullOr(Schema.String)),
    sessions: Schema.Array(SampleUserSession),
    twoFactorEnabled: Schema.Boolean,
    userId: Schema.NullOr(Schema.String),
    workspaces: Schema.Array(SampleWorkspaceSchema),
  },
  ByoXAppUpdatedRemote: {
    clientId: Schema.NullOr(Schema.String),
    configured: Schema.Boolean,
    connectionsOnOtherClient: Schema.optional(Schema.Finite),
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    workspaceId: Schema.String,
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
  ChangedAnalyticsMetric: { metric: Schema.Literals(["impressions", "engagements", "views"]) },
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
  ChangedComposerFirstComment: { value: Schema.String },
  ChangedComposerInstagramFormat: { format: Schema.Literals(["feed", "reel", "story"]) },
  ChangedComposerScheduledAt: { value: Schema.String },
  ChangedComposerText: { value: Schema.String },
  ChangedComposerThreadFollowUp: { value: Schema.String },
  ChangedComposerThreadsOptions: { options: ComposerThreadsOptions },
  ChangedComposerTiktokMode: { mode: Schema.Literals(["directPost", "draftInbox"]) },
  ChangedComposerTiktokOptions: { options: ComposerTikTokOptions },
  ChangedComposerTitle: { value: Schema.String },
  ChangedComposerXOverride: { value: Schema.String },
  ChangedComposerYoutubeOptions: { options: ComposerYouTubeOptions },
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
  ConfirmedKeptAccounts: {},
  KeptAccountsSaved: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    tier: PlanTier,
    workspaceId: Schema.String,
  },
  ResumedConnections: { connectionIds: Schema.Array(Schema.String) },
  ToggledKeptAccount: { connectionId: Schema.String },
  ChangedPreviewPlatform: { platform: SocialPlatform },
  ChangedPublishDensity: { density: Schema.Literals(["cards", "rows"]) },
  ChangedPublishPlatformFilter: {
    filter: Schema.Union([Schema.Literal("all"), SocialPlatform]),
  },
  ChangedPublishSearchQuery: { query: Schema.String },
  ChangedPublishSort: { sort: Schema.Literals(["soonest", "latest", "status", "title"]) },
  ChangedPublishStatusFilter: {
    filter: Schema.Literals([
      "all",
      "draft",
      "inReview",
      "approved",
      "scheduled",
      "published",
      "failed",
    ]),
  },
  ChangedPublishViewMode: { view: Schema.Literals(["list", "calendar", "queue"]) },
  ChangedQueueSlotDay: { dayOfWeek: Schema.Int },
  ChangedQueueSlotTime: { time: Schema.String },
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
  ChangedWithdrawEmail: { value: Schema.String },
  ChangedWithdrawName: { value: Schema.String },
  ChangedWorkspaceLogoColorDraft: { color: Schema.String },
  ChangedWorkspaceNameDraft: { name: Schema.String },
  ChangedWorkspaceSlugDraft: { slug: Schema.String },
  ChangedWorkspaceTimezoneDraft: { timezone: Schema.String },
  ChangedXBillingMode: { mode: XBillingMode },
  ChoseAnalyticsConsent: { choice: Schema.Literals(["granted", "declined"]) },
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
    workspaceId: Schema.String,
  },
  ClosedComposer: {},
  ClosedModal: {},
  ClosedOverlays: {},
  ConfirmedTwoFactorSetup: {},
  ConfirmedWithdrawContract: {},
  ConnectedClientAdNetwork: { network: AdNetwork },
  ConnectedClientPlatform: {
    loginKind: Schema.optional(LinkedInLoginKind),
    platform: SocialPlatform,
  },
  ContractWithdrawnRemote: {
    acknowledgedEmail: Schema.NullOr(Schema.String),
    emailDelivered: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    referenceId: Schema.NullOr(Schema.String),
    refundedCents: Schema.Finite,
    workspaceId: Schema.String,
  },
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
    /** OAuth client whose app was just revoked or deleted, which also ended all its grants. */
    revokedClientId: Schema.optional(Schema.String),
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
    durationMs: Schema.optional(Schema.NullOr(Schema.Finite)),
    filename: Schema.String,
    height: Schema.optional(Schema.NullOr(Schema.Finite)),
    mediaAssetId: Schema.String,
    mimeType: Schema.String,
    publicUrl: Schema.String,
    width: Schema.optional(Schema.NullOr(Schema.Finite)),
    workspaceId: Schema.String,
  },
  MovedXLinkToSelfReply: {},
  NavigatedAuthMode: { mode: Schema.Literals(["login", "signup"]) },
  NavigatedBackToWorkspace: {},
  NavigatedToLogin: {},
  NavigatedToSection: {
    section: Schema.Literals(["overview", "publish", "media", "analytics", "ads", "settings"]),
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
    workspaceId: Schema.String,
  },
  OAuthConsentCompleted: {
    accepted: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    redirected: Schema.optional(Schema.Boolean),
  },
  OAuthConsentDetailsLoaded: {
    details: Schema.NullOr(OAuthConsentDetailsSchema),
    error: Schema.NullOr(Schema.String),
  },
  OAuthGrantRevokeCompleted: {
    error: Schema.NullOr(Schema.String),
    grantId: Schema.String,
    ok: Schema.Boolean,
  },
  OAuthGrantsLoaded: {
    error: Schema.NullOr(Schema.String),
    grants: Schema.Array(OAuthGrantRemoteSchema),
    workspaceId: Schema.String,
  },
  OpenedBillingPortal: {},
  OpenedBoostForPost: { postId: Schema.String },
  OpenedClientConnectPreview: {},
  OpenedFilterCategory: { categoryId: Schema.String },
  OpenedFilterShortcut: {},
  OpenedModal: { modal: ActiveModalLiteral },
  OpenedNewPost: {},
  OpenedNewPostForDate: { date: Schema.String },
  OpenedPostInComposer: { postId: Schema.String },
  OpenedReviewBatchPreview: {},
  PickedNextQueueSlot: {},
  PickedUploadFile: {},
  PostSavedRemote: {
    draft: ComposerDraft,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    postId: Schema.String,
    status: Schema.Literals(["draft", "inReview", "scheduled"]),
    workspaceId: Schema.String,
  },
  PressedEscape: {},
  PublicConnectLoaded: {
    allowedAdNetworks: Schema.Array(AdNetwork),
    allowedPlatforms: Schema.Array(SocialPlatform),
    error: Schema.NullOr(Schema.String),
    label: Schema.String,
    oauthProviders: Schema.optional(Schema.NullOr(OAuthProvidersModelSchema)),
    ok: Schema.Boolean,
    token: Schema.String,
  },
  PublicReviewDecisionCompleted: {
    /** The post changed after the page was loaded, so the page has to load it again. */
    contentChanged: Schema.optional(Schema.Boolean),
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    postId: Schema.String,
    previousDecision: Schema.NullOr(SampleReviewDecision),
    previousPostStatus: Schema.optional(Schema.NullOr(PostStatus)),
    token: Schema.String,
  },
  PublicReviewLoaded: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    posts: Schema.Array(PublicReviewPostItemSchema),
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
    refresh: Schema.optional(WorkspaceHydrationRefresh),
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
    workspaceId: Schema.String,
  },
  RemoteWorkspaceBootstrapped: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    workspace: Schema.NullOr(SampleWorkspaceSchema),
  },
  RemovedByoXApp: {},
  RemovedMember: { memberId: Schema.String },
  RemovedPaymentMethod: {},
  RemovedQueueSlot: { dayOfWeek: Schema.Int, time: Schema.String },
  RemovedXLinksForCloud: {},
  RequestedComposerDismiss: {},
  ResetAuditDisplay: {},
  ResetClientConnectLink: {},
  ResetConnectionsDisplay: {},
  ResetDevLogsDisplay: {},
  ResetMediaDisplay: {},
  ResetMembersDisplay: {},
  ResetPublishDisplay: {},
  ResolvedAnalyticsConsent: { consent: AnalyticsConsent, userId: Schema.String },
  RetriedFailedPost: { postId: Schema.String },
  RetriedSessionCheck: {},
  ReviewBatchCreated: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    reviewUrl: Schema.String,
    workspaceId: Schema.String,
  },
  ReviewedPost: {
    decision: Schema.Literals(["approved", "changesRequested"]),
    postId: Schema.String,
  },
  ChangedThreadsPlaceQuery: { value: Schema.String },
  RetriedTikTokCreatorInfo: {},
  SearchedThreadsPlaces: {},
  ThreadsPlacesLoaded: {
    error: Schema.NullOr(Schema.String),
    places: Schema.Array(ThreadsPlaceSchema),
    query: Schema.String,
    workspaceId: Schema.String,
  },
  RevokedAllOtherSessions: {},
  RevokedApiKey: { keyId: Schema.String },
  RevokedConnectLink: { connectLinkId: Schema.String },
  RevokedInvitation: { invitationId: Schema.String },
  RevokedOAuthApp: { appId: Schema.String },
  RevokedOAuthGrant: { grantId: Schema.String },
  RevokedReviewBatch: { reviewBatchId: Schema.String },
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
    workspaceId: Schema.String,
  },
  SelectedApiKeyPreset: { preset: Schema.Literals(["all", "readOnly", "restricted"]) },
  SelectedIdentityMediaFile: {
    filename: Schema.String,
    scope: Schema.Literals(["workspace", "account"]),
  },
  SelectedOAuthConsentWorkspace: { workspaceId: Schema.String },
  SelectedOnboardingRole: { role: Schema.Literals(["creator", "agency"]) },
  SelectedWorkspace: { workspaceId: Schema.String },
  SentTestWebhook: { webhookId: Schema.String },
  SignOutCompleted: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    status: Schema.Int,
    welcomeSwitch: Schema.optional(Schema.Boolean),
  },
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
  TikTokCreatorInfoLoaded: {
    creatorInfo: Schema.NullOr(TikTokCreatorInfoSchema),
    error: Schema.optional(Schema.NullOr(Schema.String)),
    ok: Schema.optional(Schema.Boolean),
    socialAccountId: Schema.optional(Schema.String),
    workspaceId: Schema.String,
  },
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
  ToggledTwoFactorTrustDevice: {},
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
    workspaceId: Schema.String,
  },
  WebhookTestCompleted: {
    deliveryStatus: Schema.String,
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    webhookId: Schema.String,
    workspaceId: Schema.String,
  },
  WorkspaceErasedRemote: {
    error: Schema.NullOr(Schema.String),
    ok: Schema.Boolean,
    workspaceId: Schema.String,
  },
  WorkspaceHydratedRemote: {
    error: Schema.optional(Schema.NullOr(Schema.String)),
    failedSections: Schema.optional(Schema.Array(WorkspaceHydrationSection)),
    hydratedPostId: Schema.optional(Schema.String),
    hydrationSeq: Schema.Int,
    isRollback: Schema.optional(Schema.Boolean),
    loadedSections: Schema.optional(Schema.Array(WorkspaceHydrationSection)),
    refresh: Schema.optional(WorkspaceHydrationRefresh),
    replacedPostId: Schema.optional(Schema.String),
    syncDrafts: Schema.Boolean,
    workspace: SampleWorkspaceSchema,
  },
});

export type AppMessage = typeof AppMessage.Type;

const WorkspaceHydrationTrackerSchema = Schema.Struct({
  fullInFlightSeq: Schema.Int,
  latestFullSeq: Schema.Int,
  postSeqs: Schema.Record(Schema.String, Schema.Int),
  sectionSeqs: Schema.Record(Schema.String, Schema.Int),
});

type WorkspaceHydrationTracker = typeof WorkspaceHydrationTrackerSchema.Type;

export const AppModel = Schema.Struct({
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
  analyticsConsent: AnalyticsConsent,
  analyticsConsentUserId: Schema.NullOr(Schema.String),
  analyticsCsvOpen: Schema.Boolean,
  analyticsMetric: Schema.Literals(["impressions", "engagements", "views"]),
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
  authStatus: Schema.Literals(["checking", "authenticated", "unauthenticated", "error"]),
  authSubmitting: Schema.Boolean,
  authTwoFactorCode: Schema.String,
  authTwoFactorRequired: Schema.Boolean,
  authTwoFactorTrustDevice: Schema.Boolean,
  authTwoFactorUseBackup: Schema.Boolean,
  blueskyAppPassword: Schema.String,
  blueskyIdentifier: Schema.String,
  boostPostId: Schema.NullOr(Schema.String),
  browserOnline: Schema.Boolean,
  byoXClientIdDraft: Schema.String,
  byoXClientSecretDraft: Schema.String,
  calendarPeriodOffset: Schema.Finite,
  calendarRange: Schema.Literals(["week", "month"]),
  chartRange: Schema.Literals(["7d", "14d", "30d"]),
  commandPaletteOpen: Schema.Boolean,
  commandQuery: Schema.String,
  composerBaselineDraft: ComposerDraft,
  composerDraft: ComposerDraft,
  composerPreviewPlatform: Schema.NullOr(SocialPlatform),
  composerSavedNotice: Schema.NullOr(Schema.String),
  composerThreadsPlaceQuery: Schema.String,
  composerThreadsPlaces: Schema.Array(ThreadsPlaceSchema),
  /** The post the search was made for, `null` for a new one. */
  composerThreadsPlacesFor: Schema.NullOr(Schema.String),
  composerThreadsPlacesError: Schema.NullOr(Schema.String),
  composerThreadsPlacesStatus: Schema.Literals(["idle", "loading", "loaded", "error"]),
  composerTikTokCreatorInfo: Schema.NullOr(TikTokCreatorInfoSchema),
  composerTikTokCreatorInfoAccountId: Schema.NullOr(Schema.String),
  composerTikTokCreatorInfoError: Schema.NullOr(Schema.String),
  composerTikTokCreatorInfoStatus: Schema.Literals(["idle", "loading", "loaded", "error"]),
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
  keepAccountsTier: PlanTier,
  keptAccountIds: Schema.Array(Schema.String),
  withdrawConsumerEmail: Schema.String,
  withdrawConsumerName: Schema.String,
  withdrawError: Schema.NullOr(Schema.String),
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
  oauthConsentDetails: Schema.NullOr(OAuthConsentDetailsSchema),
  oauthConsentWorkspaceId: Schema.String,
  /** Connected apps on the open settings page. An empty workspace id means the person's own. */
  oauthGrants: Schema.NullOr(
    Schema.Struct({
      error: Schema.NullOr(Schema.String),
      grants: Schema.Array(OAuthGrantRemoteSchema),
      workspaceId: Schema.String,
    }),
  ),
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
    "approved",
    "scheduled",
    "published",
    "failed",
  ]),
  publishViewMode: Schema.Literals(["list", "calendar", "queue"]),
  queueSlotDayDraft: Schema.Int,
  queueSlotTimeDraft: Schema.String,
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
  samlVerifyingDomainWorkspaceId: Schema.NullOr(Schema.String),
  savingComposerWorkspaceId: Schema.NullOr(Schema.String),
  serverBillingEnabled: Schema.NullOr(Schema.Boolean),
  sessionEpoch: Schema.Int,
  sessionError: Schema.NullOr(Schema.String),
  snapshot: WorkspaceSnapshot,
  staleWorkspaceIds: Schema.Array(Schema.String),
  submittingModalWorkspaceId: Schema.NullOr(Schema.String),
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
  workspaceHydrationSeq: Schema.Record(Schema.String, Schema.Int),
  workspaceHydrationTracker: Schema.Record(Schema.String, WorkspaceHydrationTrackerSchema),
  workspaceMenuOpen: Schema.Boolean,
  wsLogoColorDraft: Schema.String,
  wsNameDraft: Schema.String,
  wsSlugDraft: Schema.String,
  wsTimezoneDraft: Schema.String,
});

export type AppModel = typeof AppModel.Type;

type AppProps = { readonly route: AppRoute };

type AppQueries = {
  readonly persistedWorkspace: Component.QueryOne<typeof WorkspaceSnapshotQuery>;
};

export type AppUpdate<Tag extends AppMessage["_tag"]> = Component.Update<
  AppModel,
  AppMessage,
  never,
  AppProps,
  AppQueries,
  Extract<AppMessage, { readonly _tag: Tag }>
>;

export type AppMsg<Tag extends AppMessage["_tag"]> = Extract<AppMessage, { readonly _tag: Tag }>;

export const resetThreadsPlacesPatch = {
  composerThreadsPlaceQuery: "",
  composerThreadsPlaces: [],
  composerThreadsPlacesFor: null,
  composerThreadsPlacesError: null,
  composerThreadsPlacesStatus: "idle" as const,
};

export const resetTikTokCreatorInfoPatch = {
  composerTikTokCreatorInfo: null,
  composerTikTokCreatorInfoAccountId: null,
  composerTikTokCreatorInfoError: null,
  composerTikTokCreatorInfoStatus: "idle" as const,
};

/** The place search as the open post sees it: one made for another post isn't shown. */
export const threadsPlaceSearch = (
  model: Pick<
    AppModel,
    | "composerDraft"
    | "composerThreadsPlaceQuery"
    | "composerThreadsPlaces"
    | "composerThreadsPlacesError"
    | "composerThreadsPlacesFor"
    | "composerThreadsPlacesStatus"
  >,
) => {
  const search =
    model.composerThreadsPlacesFor === model.composerDraft.editingPostId
      ? model
      : resetThreadsPlacesPatch;

  return {
    error: search.composerThreadsPlacesError,
    places: search.composerThreadsPlaces,
    query: search.composerThreadsPlaceQuery,
    status: search.composerThreadsPlacesStatus,
  };
};

/** The account of a network the draft goes to, the first one when there are several. */
export const draftAccountId = (
  platform: ComposerDraft["platforms"][number],
  workspace: SampleWorkspace,
  draft: ComposerDraft,
): string | null =>
  resolveTargetAccountsForPlatform(
    platform,
    activeConnections(workspace),
    draft.targetIdByKey,
    draft.targetFirstComments,
  ).accountIds[0] ?? null;

const draftTikTokAccountId = (workspace: SampleWorkspace, draft: ComposerDraft): string | null =>
  draftAccountId("tiktok", workspace, draft);

/**
 * Resolves the active TikTok creator info strictly scoped to the TikTok account the draft goes to,
 * so creator settings can never leak across workspaces or accounts.
 */
export const resolveActiveTikTokCreatorInfo = (
  model: {
    readonly composerTikTokCreatorInfo: typeof TikTokCreatorInfoSchema.Type | null;
    readonly composerTikTokCreatorInfoAccountId: string | null;
    readonly composerTikTokCreatorInfoError: string | null;
    readonly composerTikTokCreatorInfoStatus: "idle" | "loading" | "loaded" | "error";
  },
  workspace: SampleWorkspace,
  draft: ComposerDraft,
) => {
  const activeTikTokId = draftTikTokAccountId(workspace, draft);
  if (activeTikTokId === null || model.composerTikTokCreatorInfoAccountId !== activeTikTokId) {
    return {
      creatorInfo: null,
      creatorInfoError: null,
      creatorInfoStatus: "idle" as const,
    };
  }

  return {
    creatorInfo: model.composerTikTokCreatorInfo,
    creatorInfoError: model.composerTikTokCreatorInfoError,
    creatorInfoStatus: model.composerTikTokCreatorInfoStatus,
  };
};

/**
 * Single helper coordinating TikTok `creator_info` hydration and reset across every path that
 * activates a live draft (new post, open post, route change, session/workspace hydration,
 * workspace switch, media attach, platform toggle, and explicit retry).
 */
export const prepareTikTokCreatorInfoForDraft = (
  model: {
    readonly composerTikTokCreatorInfoAccountId: string | null;
    readonly composerTikTokCreatorInfoStatus: "idle" | "loading" | "loaded" | "error";
    readonly isDemoMode: boolean;
  },
  workspace: SampleWorkspace,
  draft: ComposerDraft,
  options?: {
    readonly forceReload?: boolean;
    readonly isLiveOverride?: boolean;
  },
) => {
  const tiktokAccountId = draftTikTokAccountId(workspace, draft);
  const isLive = options?.isLiveOverride ?? isLiveMutating(model);

  if (!draft.platforms.includes("tiktok") || tiktokAccountId === null || !isLive) {
    return {
      cmd: null,
      patch: resetTikTokCreatorInfoPatch,
    };
  }

  const sameAccount = model.composerTikTokCreatorInfoAccountId === tiktokAccountId;
  if (
    options?.forceReload !== true &&
    sameAccount &&
    (model.composerTikTokCreatorInfoStatus === "loaded" ||
      model.composerTikTokCreatorInfoStatus === "loading")
  ) {
    return {
      cmd: null,
      patch: {},
    };
  }

  const cmd = LoadTikTokCreatorInfoCommand.make({
    socialAccountId: tiktokAccountId,
    workspaceId: workspace.id,
  }).pipe(
    Command.map((res) =>
      AppMessage.TikTokCreatorInfoLoaded({
        creatorInfo: res.ok ? res.data.creatorInfo : null,
        error: res.ok ? null : res.error,
        ok: res.ok,
        socialAccountId: tiktokAccountId,
        workspaceId: workspace.id,
      }),
    ),
  );

  return {
    cmd,
    patch: {
      composerTikTokCreatorInfo: null,
      composerTikTokCreatorInfoAccountId: tiktokAccountId,
      composerTikTokCreatorInfoError: null,
      composerTikTokCreatorInfoStatus: "loading" as const,
    },
  };
};

export const resolveMatchingActiveTikTokAccountId = (
  model: {
    readonly composerDraft: ComposerDraft;
    readonly isDemoMode: boolean;
    readonly snapshot: WorkspaceSnapshot;
  },
  workspaceId: string,
  socialAccountId: string | undefined,
): string | null => {
  if (!isTargetWorkspaceActive(model, workspaceId)) {
    return null;
  }
  const activeTikTokId = draftTikTokAccountId(
    activeWorkspaceOf(model.snapshot),
    model.composerDraft,
  );
  if (
    activeTikTokId === null ||
    (socialAccountId !== undefined && socialAccountId !== activeTikTokId)
  ) {
    return null;
  }

  return activeTikTokId;
};

export const maybePrepareTikTokCreatorInfoForDraft = (
  enabled: boolean,
  model: {
    readonly composerTikTokCreatorInfoAccountId: string | null;
    readonly composerTikTokCreatorInfoStatus: "idle" | "loading" | "loaded" | "error";
    readonly isDemoMode: boolean;
  },
  workspace: SampleWorkspace,
  draft: ComposerDraft,
  options?: {
    readonly forceReload?: boolean;
    readonly isLiveOverride?: boolean;
  },
) =>
  enabled
    ? prepareTikTokCreatorInfoForDraft(model, workspace, draft, options)
    : { cmd: null, patch: {} };

export const isLiveMutating = (model: { readonly isDemoMode: boolean }): boolean =>
  isLiveBrowserSession() && !model.isDemoMode;

export const isTargetWorkspaceActive = (
  model: { readonly isDemoMode: boolean; readonly snapshot: WorkspaceSnapshot },
  workspaceId: string,
): boolean =>
  workspaceId.length > 0 &&
  workspaceId === activeWorkspaceOf(model.snapshot).id &&
  !model.isDemoMode;

export const hasWorkspaceId = (snapshot: WorkspaceSnapshot, workspaceId: string): boolean =>
  snapshot.workspaces.some((ws) => ws.id === workspaceId);

export const clearModalSubmittingForWorkspace = (
  model: { readonly submittingModalWorkspaceId: string | null },
  workspaceId: string,
  isTargetActive: boolean,
) =>
  model.submittingModalWorkspaceId === workspaceId ||
  (isTargetActive && model.submittingModalWorkspaceId === null)
    ? { modalSubmitting: false, submittingModalWorkspaceId: null }
    : {};

export const clearSamlVerifyingForWorkspace = (
  model: { readonly samlVerifyingDomainWorkspaceId: string | null },
  workspaceId: string,
  isTargetActive: boolean,
) =>
  model.samlVerifyingDomainWorkspaceId === workspaceId ||
  (isTargetActive && model.samlVerifyingDomainWorkspaceId === null)
    ? { samlVerifyingDomain: false, samlVerifyingDomainWorkspaceId: null }
    : {};

export const defaultNotifications = () => makeEmptyWorkspaceSnapshot().account.notifications;

export const isPublicUnauthRoute = (route: AppRoute): boolean =>
  route._tag === "Login" ||
  route._tag === "Signup" ||
  route._tag === "Review" ||
  route._tag === "Connect" ||
  route._tag === "Invite" ||
  isDemoRoute(route);

export const readInitialSystemDark = (): boolean => {
  try {
    return globalThis.window?.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
  } catch {
    return false;
  }
};

export const currentBrowserRelativePath = (route: AppRoute): string => {
  if (typeof globalThis.window !== "undefined") {
    const { pathname, search } = globalThis.window.location;
    if (isSafeRelativeRedirect(pathname)) {
      const params = new URLSearchParams(search);
      if (!params.has("error")) {
        return `${pathname}${search}`;
      }

      // The sign-in page already explains this error, so it must not come back after signing in.
      params.delete("error");
      const rest = params.toString();

      return rest.length > 0 ? `${pathname}?${rest}` : pathname;
    }
  }

  return AppRoute.printPath(route);
};

export const assignRelativeRedirectIfSafe = (redirectTarget: string | undefined): boolean => {
  if (
    redirectTarget === undefined ||
    !isSafeRelativeRedirect(redirectTarget) ||
    typeof globalThis.window === "undefined"
  ) {
    return false;
  }

  globalThis.window.location.assign(redirectTarget);

  return true;
};

interface ParsedConnectedSearch {
  readonly adNetworks: readonly AdNetwork[];
  readonly oauthError: string | null;
  readonly platforms: readonly SocialPlatform[];
}

export const parseConnectedFromLocationSearch = (): ParsedConnectedSearch => {
  if (typeof globalThis.window === "undefined") {
    return { adNetworks: [], oauthError: null, platforms: [] };
  }

  const params = new URLSearchParams(globalThis.window.location.search);
  const connectedRaw = params.get("connected")?.trim() ?? "";
  const oauthErrorRaw = params.get("oauth_error")?.trim() ?? "";
  // "tiktok" and "x" name both a social platform and an ad network; the account ID tells them apart.
  const accountId = params.get("accountId") ?? "";
  const platforms: SocialPlatform[] = [];
  const adNetworks: AdNetwork[] = [];

  if (connectedRaw.length > 0) {
    const social = Schema.decodeUnknownOption(SocialPlatform)(connectedRaw);
    if (Option.isSome(social) && !accountId.startsWith("ad_")) {
      platforms.push(social.value);
    }

    const adNet = Schema.decodeUnknownOption(AdNetwork)(connectedRaw);
    if (Option.isSome(adNet) && !accountId.startsWith("soc_")) {
      adNetworks.push(adNet.value);
    }
  }

  return {
    adNetworks,
    oauthError: oauthErrorRaw.length > 0 ? oauthErrorRaw : null,
    platforms,
  };
};

export const triggerCsvBlobDownload = (csv: string, filename: string): void => {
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

export const readBrowserSearchParams = (): URLSearchParams => {
  const search = globalThis.window?.location?.search ?? "";

  return new URLSearchParams(search);
};

const signInErrorMessages = new Map([
  [
    "INVALID_TOKEN",
    "This confirmation link isn't valid. Create the account again with the same address and we'll mail you a new one.",
  ],
  [
    "TOKEN_EXPIRED",
    "This confirmation link has expired. Create the account again with the same address and we'll mail you a new one. If you already confirmed your address, sign in.",
  ],
  [
    "account_not_linked",
    "This sign-in method isn't connected to your account. Sign in another way, or confirm your email address first. If you need a new confirmation link, create the account again with the same address.",
  ],
  [
    "email_changed_in_directory",
    "Your address changed in your company's directory. Sign in with your earlier address.",
  ],
  [
    "email_not_verified",
    "Confirm your email address first, with the newest link we mailed you. After an hour, sign in again for a new one.",
  ],
  [
    "email_outside_saml_domain",
    "Your email address isn't on the domain your company verified for SAML sign-in.",
  ],
  [
    "saml_response_too_large",
    "Your company's sign-in sent more information about you than Peal accepts. Ask your administrator to send fewer groups or attributes to Peal.",
  ],
]);

/** What a confirmation link or a sign-in provider sent back to the app in its address. */
export const readSignInReply = (params: URLSearchParams) => ({
  authError: signInErrorMessages.get(params.get("error") ?? "") ?? null,
  authNotice:
    params.get("confirm") === "email"
      ? "Enter your password to confirm your email address. If you didn't choose one, create the account again with your own."
      : null,
});

/** For a link that needs a password, opened while this browser is signed in to another account. */
export const confirmWhileSignedInNotice = (signedInAs: string): string =>
  `Your new address isn't confirmed yet, and you're signed in as ${signedInAs}. To confirm the new address, enter it here with its password. If you didn't choose a password, create the account again with your own.`;

export const extractPendingOAuthQueryFromWindow = (): string => {
  const raw = (globalThis.window?.location?.search ?? "").replace(/^\?/u, "");
  if (raw.includes("response_type=") || raw.includes("client_id=") || raw.includes("sig=")) {
    return raw;
  }

  return "";
};

export const toSubscribableWebhookEvents = (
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

export const normalizeMediaTypeValue = (mimeType: string): MediaType => {
  const decoded = Schema.decodeUnknownOption(MediaType)(mimeType);

  return Option.isSome(decoded) ? decoded.value : "image/png";
};

const toSparsePostAnnotations = (
  post: SamplePost,
): Pick<
  PersistedPostLocalMeta,
  "firstComment" | "linkedAdCampaignId" | "liveVerified" | "liveVerifiedNote"
> => ({
  ...(post.firstCommentSynced !== true && post.firstComment.length > 0
    ? { firstComment: post.firstComment }
    : {}),
  ...(post.linkedAdCampaignId !== null ? { linkedAdCampaignId: post.linkedAdCampaignId } : {}),
  ...(post.liveVerified && post.status !== "published" ? { liveVerified: true } : {}),
  ...(post.liveVerifiedNote !== null ? { liveVerifiedNote: post.liveVerifiedNote } : {}),
});

const toSparsePostCopyMeta = (
  post: SamplePost,
): Pick<PersistedPostLocalMeta, "sortOrder" | "title" | "xThreadFollowUpOverride"> => ({
  ...(post.scheduledAt === null || post.scheduledAt === undefined
    ? { sortOrder: post.sortOrder }
    : {}),
  ...(post.titleSynced !== true && post.titleDerived !== true ? { title: post.title } : {}),
  ...(post.partsSynced !== true && post.xThreadFollowUpOverride !== undefined
    ? { xThreadFollowUpOverride: post.xThreadFollowUpOverride }
    : {}),
});

const toSparsePostLocalMeta = (post: SamplePost): PersistedPostLocalMeta | null => {
  const entry: PersistedPostLocalMeta = {
    ...toSparsePostAnnotations(post),
    ...toSparsePostCopyMeta(post),
  };

  return Object.keys(entry).length > 0 ? entry : null;
};

export const persistWorkspaceLocalMeta = (userId: string, workspace: SampleWorkspace): void => {
  if (userId.trim().length === 0 || workspace.id.trim().length === 0) {
    return;
  }

  const existingPosts = readWorkspacePostsLocalMeta(userId, workspace.id);
  const postMetaById: Record<string, PersistedPostLocalMeta> =
    workspace.postsSynced === true ? {} : { ...existingPosts };

  for (const post of workspace.posts) {
    const entry = toSparsePostLocalMeta(post);
    if (entry !== null) {
      postMetaById[post.id] = entry;
    } else if (workspace.postsSynced !== true) {
      delete postMetaById[post.id];
    }
  }

  saveWorkspaceLocalMeta(userId, workspace.id, {
    logoColor: workspace.logoColor,
    mediaAssets: [...workspace.mediaAssets],
    postMetaById,
  });
};

export const persistTargetPostIfLive = (
  model: { readonly isDemoMode: boolean },
  snapshot: WorkspaceSnapshot,
  workspaceId: string,
  post: SamplePost,
): void => {
  if (!isLiveMutating(model)) {
    return;
  }

  const userId = snapshot.account.id ?? "";
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return;
  }

  const existingPosts = readWorkspacePostsLocalMeta(userId, workspaceId) ?? {};
  const nextEntry = toSparsePostLocalMeta(post);
  if (nextEntry === null) {
    if (existingPosts[post.id] === undefined) {
      return;
    }

    const { [post.id]: _removed, ...rest } = existingPosts;
    saveWorkspacePostsLocalMeta(userId, workspaceId, rest);

    return;
  }

  saveWorkspacePostsLocalMeta(userId, workspaceId, {
    ...existingPosts,
    [post.id]: nextEntry,
  });
};

export const persistWorkspaceMediaIfLive = (
  model: { readonly isDemoMode: boolean },
  snapshot: WorkspaceSnapshot,
  workspace: SampleWorkspace,
): void => {
  if (!isLiveMutating(model)) {
    return;
  }

  saveWorkspaceMediaLocalMeta(snapshot.account.id ?? "", workspace.id, workspace.mediaAssets);
};

export const persistTargetMediaIfLive = (
  model: { readonly isDemoMode: boolean },
  snapshot: WorkspaceSnapshot,
  workspaceId: string,
): void => {
  if (!isLiveMutating(model)) {
    return;
  }

  const target = snapshot.workspaces.find((ws) => ws.id === workspaceId);
  if (target !== undefined) {
    saveWorkspaceMediaLocalMeta(snapshot.account.id ?? "", target.id, target.mediaAssets);
  }
};

export const scheduleWorkspaceMediaPersistIfLive = (
  model: { readonly isDemoMode: boolean },
  snapshot: WorkspaceSnapshot,
  workspace: SampleWorkspace,
): void => {
  if (!isLiveMutating(model)) {
    return;
  }

  scheduleWorkspaceMediaLocalMeta(snapshot.account.id ?? "", workspace.id, workspace.mediaAssets);
};

export const persistWorkspaceLogoColorIfLive = (
  model: { readonly isDemoMode: boolean },
  snapshot: WorkspaceSnapshot,
  workspace: SampleWorkspace,
): void => {
  if (!isLiveMutating(model)) {
    return;
  }

  saveWorkspaceLogoColorLocalMeta(snapshot.account.id ?? "", workspace.id, workspace.logoColor);
};

export { flushPendingWorkspaceMediaLocalMeta };

const resolveMergedDimensions = (localDims: string, fallbackDims: string): string =>
  localDims.length > 0 && localDims !== "Original" ? localDims : fallbackDims;

const mergeSingleMediaAsset = (
  asset: SampleMediaAsset,
  local: SampleMediaAsset | undefined,
): SampleMediaAsset => {
  if (local === undefined) {
    return asset;
  }

  const { altTextReplaces } = local;
  const altText =
    (altTextReplaces !== undefined || local.altText.trim().length > 0) &&
    local.altText !== local.filename
      ? local.altText
      : asset.altText;

  return {
    ...asset,
    altText,
    ...(altTextReplaces !== undefined ? { altTextReplaces } : {}),
    dimensions: resolveMergedDimensions(local.dimensions, asset.dimensions),
    durationLabel: local.durationLabel ?? asset.durationLabel,
    ...(local.durationMs !== undefined ? { durationMs: local.durationMs } : {}),
    ...(local.height !== undefined ? { height: local.height } : {}),
    ...(local.width !== undefined ? { width: local.width } : {}),
  };
};

const mergeHydratedMediaAssets = (
  existing: SampleWorkspace | undefined,
  persisted: ReturnType<typeof readWorkspaceLocalMeta>,
  incoming: SampleWorkspace,
): readonly SampleMediaAsset[] => {
  if (incoming.mediaSynced === true) {
    const localMediaById = new Map(
      [...(persisted?.mediaAssets ?? []), ...(existing?.mediaAssets ?? [])].map((asset) => [
        asset.id,
        asset,
      ]),
    );
    return incoming.mediaAssets.map((asset) =>
      mergeSingleMediaAsset(asset, localMediaById.get(asset.id)),
    );
  }

  if (incoming.mediaAssets.length > 0) {
    return incoming.mediaAssets;
  }
  if (existing !== undefined && existing.mediaAssets.length > 0) {
    return existing.mediaAssets;
  }
  return persisted?.mediaAssets ?? [];
};

const mergeHydratedQueueSlots = (
  existing: SampleWorkspace | undefined,
  incoming: SampleWorkspace,
) =>
  incoming.queueSlotsSynced === true
    ? { queueSlots: [...(incoming.queueSlots ?? [])], queueSlotsSynced: true }
    : {
        queueSlots: [...(existing?.queueSlots ?? incoming.queueSlots ?? [])],
        ...(existing?.queueSlotsSynced !== undefined
          ? { queueSlotsSynced: existing.queueSlotsSynced }
          : {}),
      };

type PersistedPostLocalMeta = NonNullable<
  NonNullable<ReturnType<typeof readWorkspaceLocalMeta>>["postMetaById"]
>[string];

const isCustomLegacyTitle = (
  candidate: string | undefined,
  derivedTitle: string,
): candidate is string =>
  candidate !== undefined &&
  candidate.trim().length > 0 &&
  candidate !== "Untitled post" &&
  candidate !== derivedTitle;

const resolveMergedPostTitle = (
  post: SamplePost,
  localPost: SamplePost | undefined,
  savedMeta: PersistedPostLocalMeta | undefined,
) => {
  if (post.titleSynced === true) {
    return {
      title: post.title,
      ...(post.titleDerived !== undefined ? { titleDerived: post.titleDerived } : {}),
    };
  }

  const derivedTitle = derivePostTitle(post.text);
  if (
    localPost !== undefined &&
    localPost.titleDerived !== true &&
    isCustomLegacyTitle(localPost.title, derivedTitle)
  ) {
    return { title: localPost.title, titleDerived: false };
  }

  if (isCustomLegacyTitle(savedMeta?.title, derivedTitle)) {
    return { title: savedMeta.title, titleDerived: false };
  }

  return {
    title: post.title,
    ...(post.titleDerived !== undefined ? { titleDerived: post.titleDerived } : {}),
  };
};

const resolveMergedPostSortOrder = (
  post: SamplePost,
  localPost: SamplePost | undefined,
  savedMeta: PersistedPostLocalMeta | undefined,
): number => {
  if (post.scheduledAt !== undefined && post.scheduledAt !== null) {
    return post.sortOrder;
  }
  return localPost?.sortOrder ?? savedMeta?.sortOrder ?? post.sortOrder;
};

const resolveMergedLiveVerified = (
  post: SamplePost,
  localPost: SamplePost | undefined,
  savedMeta: PersistedPostLocalMeta | undefined,
): boolean =>
  post.liveVerified || localPost?.liveVerified === true || savedMeta?.liveVerified === true;

const resolveMergedPostAnnotations = (
  post: SamplePost,
  localPost: SamplePost | undefined,
  savedMeta: PersistedPostLocalMeta | undefined,
) => ({
  firstComment:
    post.firstCommentSynced === true
      ? post.firstComment
      : post.firstComment || localPost?.firstComment || savedMeta?.firstComment || "",
  linkedAdCampaignId:
    localPost?.linkedAdCampaignId ?? savedMeta?.linkedAdCampaignId ?? post.linkedAdCampaignId,
  liveVerified: resolveMergedLiveVerified(post, localPost, savedMeta),
  liveVerifiedNote:
    localPost?.liveVerifiedNote ?? savedMeta?.liveVerifiedNote ?? post.liveVerifiedNote,
});

const mergeHydratedPost = (
  post: SamplePost,
  localPost: SamplePost | undefined,
  savedMeta: PersistedPostLocalMeta | undefined,
): SamplePost => {
  const xFollowUpOverride =
    post.partsSynced === true
      ? post.xThreadFollowUpOverride
      : (localPost?.xThreadFollowUpOverride ?? savedMeta?.xThreadFollowUpOverride);
  const altTextByMediaId =
    post.partsSynced === true
      ? post.altTextByMediaId
      : (post.altTextByMediaId ?? localPost?.altTextByMediaId);
  const preservedParts =
    post.partsSynced === true
      ? post.preservedParts
      : (post.preservedParts ?? localPost?.preservedParts);
  const targetFirstComments =
    post.firstCommentSynced === true
      ? post.targetFirstComments
      : (post.targetFirstComments ?? localPost?.targetFirstComments);

  return {
    ...post,
    ...(altTextByMediaId !== undefined ? { altTextByMediaId } : {}),
    ...(preservedParts !== undefined ? { preservedParts } : {}),
    ...resolveMergedPostAnnotations(post, localPost, savedMeta),
    sortOrder: resolveMergedPostSortOrder(post, localPost, savedMeta),
    ...(targetFirstComments !== undefined ? { targetFirstComments } : {}),
    ...resolveMergedPostTitle(post, localPost, savedMeta),
    ...(xFollowUpOverride !== undefined ? { xThreadFollowUpOverride: xFollowUpOverride } : {}),
  };
};

const mergeHydratedPostsList = (
  existing: SampleWorkspace | undefined,
  persisted: ReturnType<typeof readWorkspaceLocalMeta>,
  incoming: SampleWorkspace,
) => {
  const existingPostsById = new Map((existing?.posts ?? []).map((post) => [post.id, post]));
  const persistedPostMeta = persisted?.postMetaById ?? {};

  return incoming.posts.map((post) =>
    mergeHydratedPost(post, existingPostsById.get(post.id), persistedPostMeta[post.id]),
  );
};

interface SinglePostHydrationMerge {
  readonly hydratedPostId?: string | undefined;
  readonly replacedPostId?: string | undefined;
}

const applySinglePostHydration = (
  posts: readonly SamplePost[],
  existing: SampleWorkspace | undefined,
  persisted: ReturnType<typeof readWorkspaceLocalMeta>,
  incoming: SampleWorkspace,
  postMerge: SinglePostHydrationMerge,
): readonly SamplePost[] => {
  const mergedSingle = mergeHydratedPostsList(existing, persisted, incoming)[0];
  const { hydratedPostId, replacedPostId } = postMerge;
  if (mergedSingle === undefined) {
    return posts.filter((post) => post.id !== hydratedPostId && post.id !== replacedPostId);
  }

  if (posts.some((post) => post.id === mergedSingle.id)) {
    return posts.flatMap((post) => {
      if (post.id === mergedSingle.id) {
        return [mergedSingle];
      }

      return post.id === replacedPostId ? [] : [post];
    });
  }

  return [
    mergedSingle,
    ...posts.filter((post) => post.id !== hydratedPostId && post.id !== replacedPostId),
  ];
};

const applyLoadedPostsSection = (
  next: SampleWorkspace,
  existing: SampleWorkspace | undefined,
  persisted: ReturnType<typeof readWorkspaceLocalMeta>,
  incoming: SampleWorkspace,
  loaded: ReadonlySet<WorkspaceHydrationSection>,
  postMerge?: SinglePostHydrationMerge,
): SampleWorkspace => {
  if (loaded.has("posts")) {
    return {
      ...next,
      posts: mergeHydratedPostsList(existing, persisted, incoming),
      postsSynced: true,
      ...(incoming.reviewMedia !== undefined ? { reviewMedia: incoming.reviewMedia } : {}),
    };
  }
  if (loaded.has("post") && postMerge?.hydratedPostId !== undefined) {
    return {
      ...next,
      posts: applySinglePostHydration(next.posts, existing, persisted, incoming, postMerge),
    };
  }

  return next;
};

const mergeHydratedMember = (
  incoming: SampleTeamMember,
  existing: SampleTeamMember | undefined,
  hasEnterpriseProfiles: boolean,
): SampleTeamMember => {
  if (existing === undefined) {
    return incoming;
  }

  const hasProfile = incoming.email.length > 0;
  const email = hasProfile ? incoming.email : existing.email;
  const name =
    incoming.name.length > 0 && incoming.name !== incoming.id ? incoming.name : existing.name;
  const mfaEnabled =
    hasEnterpriseProfiles && hasProfile
      ? incoming.mfaEnabled
      : existing.mfaEnabled || incoming.mfaEnabled;

  return { ...incoming, email, mfaEnabled, name };
};

const mergeHydratedMembers = (
  existing: SampleWorkspace | undefined,
  incoming: readonly SampleTeamMember[],
  hasEnterpriseProfiles: boolean,
): SampleTeamMember[] => {
  if (existing === undefined || existing.members.length === 0) {
    return [...incoming];
  }

  const existingById = new Map(existing.members.map((member) => [member.id, member]));

  return incoming.map((member) =>
    mergeHydratedMember(member, existingById.get(member.id), hasEnterpriseProfiles),
  );
};

const applyLoadedCoreSections = (
  base: SampleWorkspace,
  existing: SampleWorkspace | undefined,
  persisted: ReturnType<typeof readWorkspaceLocalMeta>,
  incoming: SampleWorkspace,
  loaded: ReadonlySet<WorkspaceHydrationSection>,
  postMerge?: SinglePostHydrationMerge,
): SampleWorkspace => {
  let next = base;
  if (loaded.has("members")) {
    next = {
      ...next,
      invitations: incoming.invitations,
      logoInitials: incoming.logoInitials,
      members: mergeHydratedMembers(existing, incoming.members, loaded.has("enterprise")),
      name: incoming.name,
      slug: incoming.slug,
      timezone: incoming.timezone,
    };
  }
  if (loaded.has("connections")) {
    next = {
      ...next,
      ...(incoming.connectLinks !== undefined ? { connectLinks: incoming.connectLinks } : {}),
      connections: incoming.connections,
    };
  }
  next = applyLoadedPostsSection(next, existing, persisted, incoming, loaded, postMerge);
  if (loaded.has("reviews") && incoming.reviewBatches !== undefined) {
    next = { ...next, reviewBatches: incoming.reviewBatches };
  }
  if (loaded.has("media")) {
    next = {
      ...next,
      mediaAssets: [...mergeHydratedMediaAssets(existing, persisted, incoming)],
      mediaSynced: true,
    };
  }

  return next;
};

const firstNonEmptyString = (...values: readonly (string | undefined)[]): string => {
  for (const value of values) {
    if (value !== undefined && value.length > 0) {
      return value;
    }
  }

  return "";
};

const mergeHydratedOrganicMetrics = (
  base: SampleWorkspace,
  incoming: SampleWorkspace["organicMetrics"],
): SampleWorkspace["organicMetrics"] => {
  if (incoming.length === 0) {
    return incoming;
  }

  const postTitleById = new Map<string, string>();
  for (const post of base.posts) {
    if (post.title.length > 0) {
      postTitleById.set(post.id, post.title);
    }
  }
  const existingTitleById = new Map(
    base.organicMetrics.map((metric) => [metric.postId, metric.postTitle]),
  );

  return incoming.map((metric) => {
    if (metric.postTitle.length > 0 && metric.postTitle !== metric.postId) {
      return metric;
    }

    const resolvedTitle =
      postTitleById.get(metric.postId) ?? existingTitleById.get(metric.postId) ?? metric.postTitle;

    return resolvedTitle === metric.postTitle ? metric : { ...metric, postTitle: resolvedTitle };
  });
};

const mergeHydratedChangeProposals = (
  base: SampleWorkspace,
  incoming: SampleWorkspace["changeProposals"],
  hasActorDirectory: boolean,
): SampleWorkspace["changeProposals"] => {
  if (incoming.length === 0 || base.changeProposals.length === 0) {
    return incoming;
  }

  const existingById = new Map(base.changeProposals.map((proposal) => [proposal.id, proposal]));

  return incoming.map((proposal) => {
    const prev = existingById.get(proposal.id);
    if (prev === undefined) {
      return proposal;
    }

    return {
      ...proposal,
      campaignId: proposal.campaignId ?? prev.campaignId,
      linkedPostId: proposal.linkedPostId ?? prev.linkedPostId,
      proposedByLabel:
        !hasActorDirectory && prev.proposedByLabel.length > 0
          ? prev.proposedByLabel
          : proposal.proposedByLabel,
      verificationNote: proposal.verificationNote ?? prev.verificationNote,
    };
  });
};

const applyLoadedBillingSections = (
  base: SampleWorkspace,
  incoming: SampleWorkspace,
  loaded: ReadonlySet<WorkspaceHydrationSection>,
): SampleWorkspace => {
  let next = base;
  if (loaded.has("ads")) {
    const hasActorDirectory =
      loaded.has("members") || loaded.has("enterprise") || loaded.has("keys");
    next = {
      ...next,
      adAccounts: incoming.adAccounts,
      changeProposals: mergeHydratedChangeProposals(
        base,
        incoming.changeProposals,
        hasActorDirectory,
      ),
    };
  }
  if (loaded.has("analytics")) {
    next = {
      ...next,
      ...(incoming.adCampaigns.length > 0 ? { adCampaigns: incoming.adCampaigns } : {}),
      organicMetrics: mergeHydratedOrganicMetrics(next, incoming.organicMetrics),
    };
  }
  if (loaded.has("entitlements")) {
    next = {
      ...next,
      billingCancelled: incoming.billingCancelled,
      ...(incoming.byoXAppConfigured !== undefined
        ? { byoXAppConfigured: incoming.byoXAppConfigured }
        : {}),
      cardOnFile: incoming.cardOnFile,
      planTier: incoming.planTier,
      xBillingMode: incoming.xBillingMode,
      xMonthlyCapCents: incoming.xMonthlyCapCents,
      xPostsUsedThisMonth: incoming.xPostsUsedThisMonth,
    };
  }

  return next;
};

const applyLoadedEnterpriseSections = (
  base: SampleWorkspace,
  incoming: SampleWorkspace,
  loaded: ReadonlySet<WorkspaceHydrationSection>,
): SampleWorkspace => {
  let next = base;
  if (loaded.has("byoXApp")) {
    const nextClientId = incoming.byoXAppClientId ?? null;
    const sameClient = incoming.byoXAppConfigured === true && base.byoXAppClientId === nextClientId;
    const preservedCount = sameClient ? (base.byoXConnectionsOnOtherClient ?? 0) : 0;
    const nextOtherClientCount =
      incoming.byoXAppConfigured === true
        ? Math.max(0, incoming.byoXConnectionsOnOtherClient ?? preservedCount)
        : 0;
    next = {
      ...next,
      byoXAppClientId: nextClientId,
      ...(incoming.byoXAppConfigured !== undefined
        ? { byoXAppConfigured: incoming.byoXAppConfigured }
        : {}),
      byoXConnectionsOnOtherClient: nextOtherClientCount,
    };
  }
  if (loaded.has("enterprise")) {
    return {
      ...next,
      ...billingFlagsOf(incoming),
      apiKeys: incoming.apiKeys,
      auditLogs: incoming.auditLogs,
      developerLogs: incoming.developerLogs,
      oauthApps: incoming.oauthApps,
      samlSso: incoming.samlSso,
      scim: incoming.scim,
    };
  }
  if (loaded.has("keys") && incoming.apiKeys.length > 0) {
    return { ...next, apiKeys: incoming.apiKeys };
  }

  return next;
};

const shouldClearWorkspaceSummaryOnly = (
  hasCoreLoaded: boolean,
  isFullRefresh: boolean,
  existing: SampleWorkspace | undefined,
): boolean => hasCoreLoaded && (isFullRefresh || existing?.summaryOnly !== true);

const mergeLoadedWorkspaceSections = (
  existing: SampleWorkspace | undefined,
  persisted: ReturnType<typeof readWorkspaceLocalMeta>,
  incoming: SampleWorkspace,
  loadedSections: readonly WorkspaceHydrationSection[],
  mergedLogoColor: string,
  postMerge?: SinglePostHydrationMerge,
  isFullRefresh = true,
): SampleWorkspace => {
  if (loadedSections.length === 0) {
    return existing ?? incoming;
  }

  const loaded = new Set<WorkspaceHydrationSection>(loadedSections);
  const base = existing ?? incoming;
  const hasCoreLoaded = loaded.has("members") || loaded.has("posts") || loaded.has("connections");
  const withCore = applyLoadedCoreSections(base, existing, persisted, incoming, loaded, postMerge);
  const withBilling = applyLoadedBillingSections(withCore, incoming, loaded);
  const withAll = applyLoadedEnterpriseSections(withBilling, incoming, loaded);

  return {
    ...withAll,
    clientConnectLink: firstNonEmptyString(incoming.clientConnectLink, base.clientConnectLink),
    logoColor: mergedLogoColor,
    ...mergeHydratedQueueSlots(existing, incoming),
    reviewShareLink: firstNonEmptyString(incoming.reviewShareLink, base.reviewShareLink),
    ...(shouldClearWorkspaceSummaryOnly(hasCoreLoaded, isFullRefresh, existing)
      ? { summaryOnly: false }
      : {}),
    ...mergeHydratedWebhooks(existing, incoming),
  };
};

const mergeHydratedWebhooks = (
  existing: SampleWorkspace | undefined,
  incoming: SampleWorkspace,
) => {
  if (incoming.webhooksSynced !== true) {
    return {
      webhooks: [...(existing?.webhooks ?? incoming.webhooks)],
      ...(existing?.webhooksSynced !== undefined
        ? { webhooksSynced: existing.webhooksSynced }
        : {}),
    };
  }
  const known = new Map((existing?.webhooks ?? []).map((hook) => [hook.id, hook]));

  return {
    webhooks: incoming.webhooks.map((hook) => {
      const local = known.get(hook.id);

      return local === undefined
        ? hook
        : {
            ...hook,
            lastDeliveryStatus: local.lastDeliveryStatus,
            signingSecret: local.signingSecret,
          };
    }),
    webhooksSynced: true,
  };
};

const needsPersistedLogo = (existing: SampleWorkspace | undefined): boolean =>
  existing === undefined || existing.logoColor.length === 0;

const packPersistedMeta = (
  logoColor: string | undefined,
  mediaAssets: readonly SampleMediaAsset[] | undefined,
  postMetaById: Readonly<Record<string, PersistedPostLocalMeta>> | undefined,
): ReturnType<typeof readWorkspaceLocalMeta> => {
  const merged = {
    ...(logoColor !== undefined ? { logoColor } : {}),
    ...(mediaAssets !== undefined ? { mediaAssets } : {}),
    ...(postMetaById !== undefined ? { postMetaById } : {}),
  };

  return Object.keys(merged).length > 0 ? merged : null;
};

const readPersistedSectionsForMerge = (
  userId: string,
  workspaceId: string,
  existing: SampleWorkspace | undefined,
  loadedSections: readonly WorkspaceHydrationSection[] | undefined,
): ReturnType<typeof readWorkspaceLocalMeta> => {
  if (loadedSections === undefined) {
    return readWorkspaceLocalMeta(userId, workspaceId);
  }

  const loaded = new Set<WorkspaceHydrationSection>(loadedSections);
  const logoColor = needsPersistedLogo(existing)
    ? readWorkspaceLogoColorLocalMeta(userId, workspaceId)
    : undefined;
  const mediaAssets = loaded.has("media")
    ? readWorkspaceMediaLocalMeta(userId, workspaceId)
    : undefined;
  const postMetaById =
    loaded.has("posts") || loaded.has("post")
      ? readWorkspacePostsLocalMeta(userId, workspaceId)
      : undefined;

  return packPersistedMeta(logoColor, mediaAssets, postMetaById);
};

export const mergeHydratedWorkspace = (
  userId: string,
  existing: SampleWorkspace | undefined,
  incoming: SampleWorkspace,
  loadedSections?: readonly WorkspaceHydrationSection[],
  postMerge?: SinglePostHydrationMerge,
  isFullRefresh = true,
): SampleWorkspace => {
  const persisted = readPersistedSectionsForMerge(userId, incoming.id, existing, loadedSections);
  const mergedLogoColor = existing?.logoColor || persisted?.logoColor || incoming.logoColor;

  if (loadedSections !== undefined) {
    return mergeLoadedWorkspaceSections(
      existing,
      persisted,
      incoming,
      loadedSections,
      mergedLogoColor,
      postMerge,
      isFullRefresh,
    );
  }

  if (incoming.summaryOnly === true && existing !== undefined && existing.summaryOnly !== true) {
    return {
      ...existing,
      logoColor: mergedLogoColor,
      logoInitials: incoming.logoInitials || existing.logoInitials,
      name: incoming.name || existing.name,
      slug: incoming.slug || existing.slug,
      timezone: incoming.timezone || existing.timezone,
    };
  }

  const mergedPostsSynced = incoming.postsSynced ?? existing?.postsSynced;

  return {
    ...incoming,
    clientConnectLink: firstNonEmptyString(incoming.clientConnectLink, existing?.clientConnectLink),
    logoColor: mergedLogoColor,
    mediaAssets: [...mergeHydratedMediaAssets(existing, persisted, incoming)],
    posts: mergeHydratedPostsList(existing, persisted, incoming),
    ...(mergedPostsSynced !== undefined ? { postsSynced: mergedPostsSynced } : {}),
    ...mergeHydratedQueueSlots(existing, incoming),
    reviewShareLink: firstNonEmptyString(incoming.reviewShareLink, existing?.reviewShareLink),
    ...mergeHydratedWebhooks(existing, incoming),
  };
};

export const needsWorkspaceHydration = (
  workspace: SampleWorkspace,
  isPrimaryIndex: boolean,
): boolean =>
  workspace.summaryOnly === true || (!isPrimaryIndex && workspace.summaryOnly !== false);

export const syncDraftsForWorkspace = (workspace: SampleWorkspace) => ({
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
});

/**
 * Shared session-boundary reset patch applied across sign-out, account deletion,
 * and welcome account switching to wipe drafts, secrets, overlays, in-flight flags,
 * public viewer payloads, and toasts while advancing `sessionEpoch`.
 */
export const resetSessionStatePatch = (model: AppModel) => ({
  ...modalClosePatch,
  ...overlayClosePatch,
  accountDeleted: false,
  acctAvatarDraft: "",
  acctDefaultWorkspaceDraft: "",
  acctEmailDraft: "",
  acctMfaPasswordDraft: "",
  acctNameDraft: "",
  adDailyCapDrafts: {},
  adMonthlyCeilingDrafts: {},
  analyticsConsent: "unavailable" as const,
  analyticsConsentUserId: null,
  authEmail: "",
  authError: null,
  authName: "",
  authNotice: null,
  authPassword: "",
  authSamlDomain: "",
  authSubmitting: false,
  authTwoFactorCode: "",
  authTwoFactorRequired: false,
  authTwoFactorTrustDevice: false,
  authTwoFactorUseBackup: false,
  blueskyAppPassword: "",
  blueskyIdentifier: "",
  boostPostId: null,
  byoXClientIdDraft: "",
  byoXClientSecretDraft: "",
  composerBaselineDraft: makeDefaultComposerDraft([]),
  composerDraft: makeDefaultComposerDraft([]),
  composerPreviewPlatform: null,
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
  copiedFieldId: null,
  deleteAccountPassword: "",
  erasureCompleted: false,
  inviteEmail: "",
  mobileMenuOpen: false,
  modalSubmitting: false,
  newApiKeyName: "",
  newOAuthAppName: "",
  newOAuthRedirectUri: "",
  newWorkspaceName: "",
  newWorkspaceSlug: "",
  oauthConsentDetails: null,
  oauthConsentWorkspaceId: "",
  oauthGrants: null,
  onboardingWorkspaceName: "",
  pendingMfaBackupCodes: [],
  pendingMfaTotpUri: "",
  pendingOAuthQuery: "",
  publicConnect: null,
  publicReview: null,
  recoveryCodes: [],
  revealTokenLabel: "",
  revealTokenValue: "",
  reviewCommentDrafts: {},
  reviewerName: "",
  samlCertificateDraft: "",
  samlDomainDraft: "",
  samlEntryPointDraft: "",
  samlIssuerDraft: "",
  samlMetadataUrlDraft: "",
  samlVerifyingDomain: false,
  samlVerifyingDomainWorkspaceId: null,
  savingComposerWorkspaceId: null,
  sessionEpoch: model.sessionEpoch + 1,
  sessionError: null,
  staleWorkspaceIds: [],
  submittingModalWorkspaceId: null,
  toasts: [],
  twoFactorSetupCode: "",
  twoFactorSetupError: null,
  uploadAltText: "",
  uploadFilename: "",
  workspaceHydrationSeq: {},
  workspaceHydrationTracker: {},
  wsLogoColorDraft: "",
  wsNameDraft: "",
  wsSlugDraft: "",
  wsTimezoneDraft: "",
});

export const activateWorkspaceSideEffects = (
  accountId: string | undefined,
  workspace: SampleWorkspace,
  isDemoMode: boolean,
): void => {
  if (isDemoMode || workspace.id.length === 0) {
    setActiveBackendWorkspaceId("");

    return;
  }

  setActiveBackendWorkspaceId(workspace.id);
  if (accountId !== undefined && accountId.length > 0) {
    savePersistedSessionScope(accountId, workspace.id);
  }
  groupAppWorkspace(workspace.id, { name: workspace.name, planTier: workspace.planTier });
};

const EMPTY_HYDRATION_TRACKER: WorkspaceHydrationTracker = {
  fullInFlightSeq: 0,
  latestFullSeq: 0,
  postSeqs: {},
  sectionSeqs: {},
};

const makeFullHydrationTracker = (seq: number): WorkspaceHydrationTracker => ({
  fullInFlightSeq: seq,
  latestFullSeq: seq,
  postSeqs: {},
  sectionSeqs: {},
});

export const initialFullHydrationPatch = (shouldHydrate: boolean, workspaceId: string) =>
  shouldHydrate
    ? {
        workspaceHydrationSeq: { [workspaceId]: 1 },
        workspaceHydrationTracker: { [workspaceId]: makeFullHydrationTracker(1) },
      }
    : {
        workspaceHydrationSeq: {},
        workspaceHydrationTracker: {},
      };

export const hasStartedFullHydration = (
  model: Pick<AppModel, "workspaceHydrationTracker">,
  workspaceId: string,
): boolean => (model.workspaceHydrationTracker[workspaceId]?.latestFullSeq ?? 0) > 0;

const mustEscalateToFullRefresh = (
  model: Pick<AppModel, "staleWorkspaceIds" | "workspaceHydrationTracker">,
  workspace: SampleWorkspace,
  isRollback: boolean,
): boolean =>
  isRollback ||
  workspace.summaryOnly === true ||
  model.staleWorkspaceIds.includes(workspace.id) ||
  (model.workspaceHydrationTracker[workspace.id]?.fullInFlightSeq ?? 0) > 0;

const resolveEffectiveWorkspaceRefresh = (
  model: Pick<AppModel, "staleWorkspaceIds" | "workspaceHydrationTracker">,
  workspace: SampleWorkspace,
  isRollback: boolean,
  refresh?: WorkspaceHydrationRefresh,
): WorkspaceHydrationRefresh | undefined => {
  if (refresh === undefined || refresh._tag === "Full") {
    return undefined;
  }

  return mustEscalateToFullRefresh(model, workspace, isRollback) ? undefined : refresh;
};

const nextTrackerForRefresh = (
  current: WorkspaceHydrationTracker,
  hydrationSeq: number,
  refresh?: WorkspaceHydrationRefresh,
): WorkspaceHydrationTracker => {
  if (refresh === undefined || refresh._tag === "Full") {
    return {
      ...current,
      fullInFlightSeq: hydrationSeq,
      latestFullSeq: hydrationSeq,
    };
  }

  if (refresh._tag === "Post") {
    return {
      ...current,
      postSeqs: { ...current.postSeqs, [refresh.postId]: hydrationSeq },
      sectionSeqs: { ...current.sectionSeqs, entitlements: hydrationSeq },
    };
  }

  const nextSectionSeqs = { ...current.sectionSeqs };
  for (const section of refresh.sections) {
    nextSectionSeqs[section] = hydrationSeq;
  }

  return {
    ...current,
    sectionSeqs: nextSectionSeqs,
  };
};

export const allocateWorkspaceHydration = (
  model: Pick<AppModel, "workspaceHydrationSeq" | "workspaceHydrationTracker">,
  workspaceId: string,
  refresh?: WorkspaceHydrationRefresh,
) => {
  const hydrationSeq = (model.workspaceHydrationSeq[workspaceId] ?? 0) + 1;
  const current = model.workspaceHydrationTracker[workspaceId] ?? EMPTY_HYDRATION_TRACKER;

  return {
    hydrationSeq,
    workspaceHydrationSeq: {
      ...model.workspaceHydrationSeq,
      [workspaceId]: hydrationSeq,
    },
    workspaceHydrationTracker: {
      ...model.workspaceHydrationTracker,
      [workspaceId]: nextTrackerForRefresh(current, hydrationSeq, refresh),
    },
  };
};

export const planWorkspaceHydration = (
  model: Pick<
    AppModel,
    "staleWorkspaceIds" | "workspaceHydrationSeq" | "workspaceHydrationTracker"
  >,
  workspace: SampleWorkspace,
  options?: {
    readonly isRollback?: boolean | undefined;
    readonly refresh?: WorkspaceHydrationRefresh | undefined;
  },
) => {
  const effectiveRefresh = resolveEffectiveWorkspaceRefresh(
    model,
    workspace,
    options?.isRollback === true,
    options?.refresh,
  );
  const allocation = allocateWorkspaceHydration(model, workspace.id, effectiveRefresh);

  return {
    ...allocation,
    effectiveRefresh,
  };
};

const maxPostSeqOf = (postSeqs: Readonly<Record<string, number>>): number => {
  let max = 0;
  for (const seq of Object.values(postSeqs)) {
    if (seq > max) {
      max = seq;
    }
  }

  return max;
};

const requiredSeqForSection = (
  tracker: WorkspaceHydrationTracker,
  section: WorkspaceHydrationSection,
  hydratedPostId: string | undefined,
): number => {
  if (section === "post") {
    const postSeq = hydratedPostId !== undefined ? (tracker.postSeqs[hydratedPostId] ?? 0) : 0;

    return Math.max(tracker.latestFullSeq, tracker.sectionSeqs["posts"] ?? 0, postSeq);
  }
  if (section === "posts") {
    return Math.max(
      tracker.latestFullSeq,
      tracker.sectionSeqs["posts"] ?? 0,
      maxPostSeqOf(tracker.postSeqs),
    );
  }

  return Math.max(tracker.latestFullSeq, tracker.sectionSeqs[section] ?? 0);
};

const isFullHydrationResponse = (
  refresh: WorkspaceHydrationRefresh | undefined,
  loadedSections: readonly WorkspaceHydrationSection[] | undefined,
  failedSections: readonly WorkspaceHydrationSection[] | undefined,
): boolean => {
  if (refresh !== undefined) {
    return refresh._tag === "Full";
  }

  return (
    loadedSections === undefined ||
    loadedSections.includes("posts") ||
    (failedSections?.length ?? 0) > 0
  );
};

const isEmptyLoadedRefreshCurrent = (
  tracker: WorkspaceHydrationTracker,
  hydrationSeq: number,
  refresh: WorkspaceHydrationRefresh | undefined,
): boolean => {
  if (refresh === undefined || refresh._tag === "Full") {
    return hydrationSeq >= tracker.latestFullSeq;
  }
  if (refresh._tag === "Post") {
    return hydrationSeq >= Math.max(tracker.latestFullSeq, tracker.postSeqs[refresh.postId] ?? 0);
  }

  return refresh.sections.some(
    (section) => hydrationSeq >= Math.max(tracker.latestFullSeq, tracker.sectionSeqs[section] ?? 0),
  );
};

interface SectionAcceptanceDecision {
  readonly accepted: boolean;
  readonly sections: readonly WorkspaceHydrationSection[] | undefined;
}

const filterAcceptedHydrationSections = (
  tracker: WorkspaceHydrationTracker,
  input: {
    readonly hydratedPostId: string | undefined;
    readonly hydrationSeq: number;
    readonly loadedSections: readonly WorkspaceHydrationSection[] | undefined;
    readonly refresh: WorkspaceHydrationRefresh | undefined;
  },
): SectionAcceptanceDecision => {
  if (input.loadedSections === undefined) {
    return { accepted: true, sections: undefined };
  }
  if (input.loadedSections.length === 0) {
    return {
      accepted: isEmptyLoadedRefreshCurrent(tracker, input.hydrationSeq, input.refresh),
      sections: [],
    };
  }

  const filtered = input.loadedSections.filter(
    (section) =>
      input.hydrationSeq >= requiredSeqForSection(tracker, section, input.hydratedPostId),
  );

  return { accepted: filtered.length > 0, sections: filtered };
};

interface AcceptedWorkspaceHydration {
  readonly acceptedSections: readonly WorkspaceHydrationSection[] | undefined;
  readonly isFullRefresh: boolean;
  readonly nextWorkspaceHydrationTracker: AppModel["workspaceHydrationTracker"];
}

export const resolveHydrationAcceptance = (
  model: Pick<AppModel, "workspaceHydrationSeq" | "workspaceHydrationTracker">,
  input: {
    readonly failedSections: readonly WorkspaceHydrationSection[] | undefined;
    readonly hydratedPostId: string | undefined;
    readonly hydrationSeq: number;
    readonly loadedSections: readonly WorkspaceHydrationSection[] | undefined;
    readonly refresh: WorkspaceHydrationRefresh | undefined;
    readonly workspaceId: string;
  },
): AcceptedWorkspaceHydration | null => {
  const latestAllocatedSeq = model.workspaceHydrationSeq[input.workspaceId] ?? 0;
  if (input.hydrationSeq < 0 || input.hydrationSeq > latestAllocatedSeq) {
    return null;
  }

  const tracker = model.workspaceHydrationTracker[input.workspaceId] ?? EMPTY_HYDRATION_TRACKER;
  const isFullRefresh = isFullHydrationResponse(
    input.refresh,
    input.loadedSections,
    input.failedSections,
  );
  if (isFullRefresh && input.hydrationSeq < tracker.latestFullSeq) {
    return null;
  }

  const sectionDecision = filterAcceptedHydrationSections(tracker, input);
  if (!sectionDecision.accepted) {
    return null;
  }

  const nextWorkspaceHydrationTracker =
    isFullRefresh && tracker.fullInFlightSeq === input.hydrationSeq
      ? {
          ...model.workspaceHydrationTracker,
          [input.workspaceId]: { ...tracker, fullInFlightSeq: 0 },
        }
      : model.workspaceHydrationTracker;

  return {
    acceptedSections: sectionDecision.sections,
    isFullRefresh,
    nextWorkspaceHydrationTracker,
  };
};

export const makeSessionHydrateCommand = (sessionEpoch: number) =>
  LoadBrowserSessionCommand.make({}).pipe(
    Command.map((bundle) =>
      AppMessage.BrowserSessionHydrated({
        authenticated: bundle.session?.authenticated === true,
        billingEnabled: bundle.billingEnabled,
        email: bundle.session?.user?.email ?? null,
        githubEnabled: bundle.runtimeConfig?.providers.github === true,
        googleEnabled: bundle.runtimeConfig?.providers.google === true,
        linkedProviders: [...(bundle.session?.linkedProviders ?? [])],
        name: bundle.session?.user?.name ?? null,
        oauthProviders: bundle.oauthProviders,
        sessionEpoch,
        sessionError: bundle.sessionError,
        sessions: [...bundle.sessions],
        twoFactorEnabled: bundle.session?.user?.twoFactorEnabled === true,
        userId: bundle.session?.user?.id ?? null,
        workspaces: [...bundle.workspaces],
      }),
    ),
  );

const arraysEqual = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((item, idx) => item === right[idx]);

const targetFirstCommentsEqual = (
  left: readonly TargetFirstComment[] | undefined,
  right: readonly TargetFirstComment[] | undefined,
): boolean => {
  const normalizedLeft = left ?? [];
  const normalizedRight = right ?? [];
  return (
    normalizedLeft.length === normalizedRight.length &&
    normalizedLeft.every((item, idx) => {
      const other = normalizedRight[idx];
      return (
        other !== undefined &&
        item.platform === other.platform &&
        item.socialAccountId === other.socialAccountId &&
        item.firstComment === other.firstComment
      );
    })
  );
};

const altTextsEqual = (current: ComposerDraft, baseline: ComposerDraft): boolean =>
  current.mediaIds.every(
    (id) => current.altTextByMediaId?.[id] === baseline.altTextByMediaId?.[id],
  );

const isComposerPlatformOptionsDirty = (current: ComposerDraft, baseline: ComposerDraft): boolean =>
  // Confirming a setting can give it to an account that had none, with the same value on screen.
  JSON.stringify(current.loadedSettings ?? null) !==
    JSON.stringify(baseline.loadedSettings ?? null) ||
  current.instagramFormat !== baseline.instagramFormat ||
  current.tiktokMode !== baseline.tiktokMode ||
  current.threadsOptions?.locationId !== baseline.threadsOptions?.locationId ||
  JSON.stringify(current.tiktokOptions ?? null) !==
    JSON.stringify(baseline.tiktokOptions ?? null) ||
  JSON.stringify(current.youtubeOptions ?? null) !==
    JSON.stringify(baseline.youtubeOptions ?? null);

/** True when something that gets published differs, whatever the date and time. */
export const isComposerContentDirty = (current: ComposerDraft, baseline: ComposerDraft): boolean =>
  current.text !== baseline.text ||
  current.title !== baseline.title ||
  current.firstComment !== baseline.firstComment ||
  !targetFirstCommentsEqual(current.targetFirstComments, baseline.targetFirstComments) ||
  current.threadFollowUp !== baseline.threadFollowUp ||
  current.xOverrideText !== baseline.xOverrideText ||
  (current.xThreadFollowUpOverride ?? null) !== (baseline.xThreadFollowUpOverride ?? null) ||
  isComposerPlatformOptionsDirty(current, baseline) ||
  !arraysEqual(current.mediaIds, baseline.mediaIds) ||
  !altTextsEqual(current, baseline) ||
  !arraysEqual(current.platforms, baseline.platforms);

export const isComposerDraftDirty = (current: ComposerDraft, baseline: ComposerDraft): boolean =>
  isComposerContentDirty(current, baseline) ||
  (current.scheduledAt ?? null) !== (baseline.scheduledAt ?? null) ||
  (current.scheduledAtLocal ?? "") !== (baseline.scheduledAtLocal ?? "");

export const makeHydrateWorkspaceCmd = (
  model: { readonly serverBillingEnabled: boolean | null; readonly snapshot: WorkspaceSnapshot },
  ws: SampleWorkspace,
  hydrationSeq: number,
  syncDrafts: boolean,
  isRollback = false,
  refresh?: WorkspaceHydrationRefresh,
) => {
  const resolvedRefresh: WorkspaceHydrationRefresh = refresh ?? { _tag: "Full" };

  return HydrateWorkspaceCommand.make({
    billingEnabled: model.serverBillingEnabled ?? ws.planTier !== "selfHosted",
    ...(refresh !== undefined && refresh._tag !== "Full" ? { refresh } : {}),
    userEmail: model.snapshot.account.email,
    userId: model.snapshot.account.id ?? "",
    userName: model.snapshot.account.name,
    userTwoFactorEnabled: model.snapshot.account.mfaEnabled,
    workspaceId: ws.id,
    workspaceName: ws.name,
    workspaceSlug: ws.slug,
  }).pipe(
    Command.map(
      ({ error, failedSections, hydratedPostId, loadedSections, replacedPostId, workspace }) =>
        AppMessage.WorkspaceHydratedRemote({
          ...(error !== undefined ? { error } : {}),
          ...(failedSections !== undefined ? { failedSections: [...failedSections] } : {}),
          ...(hydratedPostId !== undefined ? { hydratedPostId } : {}),
          hydrationSeq,
          ...(isRollback ? { isRollback: true } : {}),
          ...(loadedSections !== undefined ? { loadedSections: [...loadedSections] } : {}),
          refresh: resolvedRefresh,
          ...(replacedPostId !== undefined ? { replacedPostId } : {}),
          syncDrafts,
          workspace,
        }),
    ),
  );
};

interface MutableReviewMediaItem {
  altText?: string;
  contentType?: string;
  dimensions?: string;
  fileName?: string;
  id: string;
  publicUrl?: string;
}

const normalizePublicReviewMediaItem = (
  item: NonNullable<PublicReviewBatchPayload["posts"][number]["media"]>[number],
): MutableReviewMediaItem => {
  const result: MutableReviewMediaItem = { id: item.id };
  const assign = (
    key: "altText" | "contentType" | "dimensions" | "fileName" | "publicUrl",
    value: string | null | undefined,
  ) => {
    if (value !== undefined && value !== null) {
      result[key] = value;
    }
  };
  assign("altText", item.altText);
  assign("contentType", item.contentType);
  assign("dimensions", item.dimensions);
  assign("fileName", item.fileName);
  assign("publicUrl", item.publicUrl);

  return result;
};

const collectPublicReviewTargetFirstComments = (
  targets: NonNullable<PublicReviewBatchPayload["posts"][number]["targets"]>,
) =>
  targets.flatMap((target) => {
    const trimmed = target.firstComment?.trim() ?? "";
    return trimmed.length > 0
      ? [
          {
            firstComment: trimmed,
            platform: target.platform,
            socialAccountId: target.socialAccountId,
          },
        ]
      : [];
  });

const collectPublicReviewTargetIdByKey = (
  targets: NonNullable<PublicReviewBatchPayload["posts"][number]["targets"]>,
): Readonly<Record<string, string>> | undefined => {
  const mapped: Record<string, string> = {};
  for (const target of targets) {
    const accountId = target.socialAccountId.trim();
    const targetId = target.targetId.trim();
    if (accountId.length > 0 && targetId.length > 0) {
      mapped[`${target.platform}:${accountId}`] = targetId;
    }
  }

  return Object.keys(mapped).length > 0 ? mapped : undefined;
};

const extractPublicReviewTargetExtras = (
  targets: NonNullable<PublicReviewBatchPayload["posts"][number]["targets"]>,
  sharedSelfReply: string,
) => {
  const targetFirstComments = collectPublicReviewTargetFirstComments(targets);
  const firstComment = targetFirstComments[0]?.firstComment;
  const targetIdByKey = collectPublicReviewTargetIdByKey(targets);
  const xTarget = targets.find((target) => target.platform === "x");
  const xOverrideParts = xTarget?.overrideParts;
  const hasXOverrideParts = xOverrideParts !== undefined && xOverrideParts.length > 0;
  const xOverrideText = xOverrideParts?.[0]?.text;
  const xThreadFollowUpOverride = xOverrideParts?.[1]?.text;
  const xReplyRemoved =
    sharedSelfReply.trim().length > 0 &&
    hasXOverrideParts &&
    (xOverrideParts.length < 2 || (xThreadFollowUpOverride?.trim() ?? "").length === 0);

  return {
    ...(firstComment !== undefined && firstComment.length > 0 ? { firstComment } : {}),
    ...(targetFirstComments.length > 0 ? { targetFirstComments } : {}),
    ...(targetIdByKey !== undefined ? { targetIdByKey } : {}),
    ...(hasXOverrideParts
      ? {
          xOverrideParts: xOverrideParts.map((part) => ({
            mediaIds: [...part.mediaIds],
            text: part.text,
          })),
        }
      : {}),
    ...(xOverrideText !== undefined && xOverrideText.trim().length > 0 ? { xOverrideText } : {}),
    ...(xReplyRemoved ? { xReplyRemoved: true } : {}),
    ...(xThreadFollowUpOverride !== undefined && xThreadFollowUpOverride.trim().length > 0
      ? { xThreadFollowUpOverride }
      : {}),
  };
};

const mapPublicReviewPostItem = (
  post: PublicReviewBatchPayload["posts"][number],
  filesById: ReadonlyMap<string, MutableReviewMediaItem>,
  batchTimeZone?: string | null,
) => {
  const normalizedParts =
    post.parts !== undefined && post.parts.length > 0
      ? post.parts.map(toReviewPart)
      : [{ mediaIds: [] as string[], text: post.previewText }];
  const primaryText = normalizedParts[0]?.text ?? post.previewText;
  const sharedSelfReply = normalizedParts[1]?.text ?? "";
  const media =
    post.media !== undefined && post.media.length > 0
      ? {
          media: post.media.map((item) => ({
            ...filesById.get(item.id),
            ...normalizePublicReviewMediaItem(item),
          })),
        }
      : {};
  const targets = post.targets ?? [];
  const resolvedTz = resolveTimeZoneName(post.timeZone ?? batchTimeZone);
  const formattedSchedule =
    post.scheduledAt !== null
      ? `${formatDateTimeInZone(post.scheduledAt, resolvedTz, "Unscheduled")} (${resolvedTz})`
      : "Unscheduled";

  return {
    ...extractPublicReviewTargetExtras(targets, sharedSelfReply),
    ...(post.contentDigest !== undefined ? { contentDigest: post.contentDigest } : {}),
    ...(targets.length > 0 ? { targets: targets.map(toReviewTarget) } : {}),
    id: post.postId,
    ...media,
    parts: normalizedParts,
    platforms: Array.from(new Set(targets.map((t) => t.platform))),
    scheduledAt: post.scheduledAt,
    scheduledAtLabel: formattedSchedule,
    text: primaryText,
    title: post.title?.trim() || derivePostTitle(primaryText, post.postId),
  };
};

export const mapPublicReviewPayload = (token: string, payload: PublicReviewBatchPayload) => {
  // Alt text belongs to a post, so one post never shows what another says about the same file.
  const filesById = new Map(
    (payload.media ?? []).map(({ altText: _, ...file }) => [
      file.id,
      normalizePublicReviewMediaItem(file),
    ]),
  );

  return {
    error: null as string | null,
    ok: true,
    posts: payload.posts.map((post) => mapPublicReviewPostItem(post, filesById, payload.timeZone)),
    reviewBatchId: payload.reviewBatchId,
    title: payload.title,
    token,
  };
};

export const loadPublicReviewCmd = (token: string) =>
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
  );

export const mapPublicConnectPayload = (
  token: string,
  payload: PublicConnectLinkPayload,
  oauthProviders?: OAuthProvidersStatus | null,
) => ({
  allowedAdNetworks: [...payload.allowedAdNetworks],
  allowedPlatforms: [...payload.allowedPlatforms],
  error: null as string | null,
  label: payload.label,
  ...(oauthProviders !== undefined ? { oauthProviders } : {}),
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

export const keyboardSubscriptionFor = (model: {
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

export const refreshSections = (
  ...sections: readonly WorkspaceHydrationSection[]
): WorkspaceHydrationRefresh => ({
  _tag: "Sections",
  sections,
});

export const refreshPost = (
  postId: string,
  timeZone: string,
  replacePostId?: string,
): WorkspaceHydrationRefresh => ({
  _tag: "Post",
  postId,
  ...(replacePostId !== undefined ? { replacePostId } : {}),
  timeZone,
});

export const mapRemoteAction = <E extends { readonly error: string; readonly ok: false }>(
  res: { readonly ok: true } | E,
  successMessage: string | null = null,
  refresh?: WorkspaceHydrationRefresh,
): AppMessage =>
  AppMessage.RemoteActionCompleted({
    error: res.ok ? null : res.error,
    ok: res.ok,
    ...(res.ok && refresh !== undefined ? { refresh } : {}),
    successMessage: res.ok ? successMessage : null,
  });
