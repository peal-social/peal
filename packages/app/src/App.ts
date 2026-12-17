import { InvitationId } from "@peal/domain";
import { AdNetwork, exceedsSpendCeiling } from "@peal/shared/Ads";
import {
  AdAccountId,
  AdChangeProposalId,
  MediaAssetId,
  PostId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { MediaType, SocialPlatform } from "@peal/shared/Platforms";
import { isXLinkPostBlocked } from "@peal/shared/Pricing";
import { TimeZone } from "@peal/shared/TimeZone";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import type { PealThemeMode } from "@peal/ui/app";
import { formatUsdCents, initialsOf } from "@peal/ui/app";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Head, Router, Subscription } from "effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "effect/ui/html";
import type { DomainUiFailureShape } from "./api/DomainRpcClient.ts";
import {
  formatDomainUiFailure,
  generateClientWebhookSecret,
  nextOpaqueId,
} from "./api/DomainRpcClient.ts";
import type {
  OAuthProvidersStatus,
  PublicConnectLinkPayload,
  PublicReviewBatchPayload,
} from "./api/PealBackendClient.ts";
import {
  appUrl,
  EnterpriseBackendStateSchema,
  isLiveBrowserSession,
  LiveDomainUiLayer,
  setActiveBackendWorkspaceId,
} from "./api/PealBackendClient.ts";
import {
  BootstrapWorkspaceCommand,
  ConfirmTwoFactorSetupCommand,
  ConnectBlueskyCommand,
  ContinueOAuthAuthorizeCommand,
  CreateApiKeyCommand,
  CreateConnectLinkCommand,
  CreateReviewBatchCommand,
  DeleteByoXAppCommand,
  DeleteOAuthAppCommand,
  DeleteUserAccountCommand,
  HydrateWorkspaceCommand,
  LoadBrowserSessionCommand,
  LoadPublicConnectCommand,
  LoadPublicReviewCommand,
  OpenBillingPortalCommand,
  PickAndUploadMediaFileCommand,
  RegenerateBackupCodesCommand,
  RegisterOAuthAppCommand,
  RevokeAccountSessionCommand,
  RevokeApiKeyCommand,
  RevokeOAuthAppCommand,
  RevokeOtherAccountSessionsCommand,
  RotateScimTokenCommand,
  RotateWebhookEndpointCommand,
  SaveByoXAppCommand,
  SavePostCommand,
  SaveSamlConfigCommand,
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
  overlayClosePatch,
  postToDraft,
  pushSettingsPage,
  pushWorkspaceSection,
  remainingDaysInCurrentUtcMonth,
  reviewTokenOf,
  sanitizeSlug,
  scheduledLabelForDayOfWeek,
  scopesForPreset,
  stripXLinksForCloud,
  stripXLinksToReply,
  syncSnapshotWorkspace,
  toggleDisplayProp,
  updateActiveWorkspace,
  workspaceSlugOfRoute,
} from "./app/AppHelpers.ts";
import { AppMessage, AppModel, isLiveMutating } from "./app/AppSchemas.ts";
import { renderAppView } from "./app/AppView.ts";
import { buildOrganicCsv } from "./features/analytics/AnalyticsView.ts";
import type { ComposerDraft } from "./features/composer/ComposerView.ts";
import {
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "./features/composer/ComposerView.ts";
import { defaultMediaDisplayProps } from "./features/media/MediaView.ts";
import { allApiKeyScopes } from "./features/modals/AppModals.ts";
import type { PublishViewMode } from "./features/publish/PublishView.ts";
import { defaultPublishDisplayProps } from "./features/publish/PublishView.ts";
import { defaultDevLogsDisplayProps } from "./features/settings/DeveloperSettingsViews.ts";
import {
  defaultAuditDisplayProps,
  defaultConnectionsDisplayProps,
  defaultMembersDisplayProps,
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
import { pealDomainUi } from "./persistence/DomainClients.ts";
import { AppRoute } from "./routes.ts";
import type {
  SampleChangeProposal,
  SamplePost,
  SampleReviewDecision,
  SampleUserSession,
  SampleWorkspace,
  WorkspaceSnapshot,
} from "./state/WorkspaceData.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
} from "./state/WorkspaceData.ts";
import {
  captureAppEvent,
  captureAppPageview,
  groupAppWorkspace,
  identifyAppUser,
  resetPostHogOnSignOut,
} from "./telemetry/PostHogClient.ts";

export { AppMessage, LiveDomainUiLayer };

const filterClosePatch = {
  activeFilterCategory: null,
  filterPopoverQuery: "",
  openFilterBarMenu: null,
} as const;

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

type RemoteActionReply =
  | { readonly ok: true }
  | { readonly error: string | null; readonly ok: false };

const mapRemoteAction = (options?: {
  readonly rollbackSnapshot?: WorkspaceSnapshot;
  readonly successMessage?: string | null;
}) =>
  Command.map((res: RemoteActionReply) =>
    AppMessage.RemoteActionCompleted({
      error: res.ok ? null : res.error,
      ok: res.ok,
      ...(options?.rollbackSnapshot !== undefined
        ? { rollbackSnapshot: options.rollbackSnapshot }
        : {}),
      successMessage: res.ok ? (options?.successMessage ?? null) : null,
    }),
  );

const matchDomainAction = (options?: {
  readonly rollbackSnapshot?: WorkspaceSnapshot;
  readonly successMessage?: string | null;
}) =>
  Command.match({
    onFailure: (failure: DomainUiFailureShape) =>
      AppMessage.RemoteActionCompleted({
        error: formatDomainUiFailure(failure),
        ok: false,
        ...(options?.rollbackSnapshot !== undefined
          ? { rollbackSnapshot: options.rollbackSnapshot }
          : {}),
        successMessage: null,
      }),
    onSuccess: () =>
      AppMessage.RemoteActionCompleted({
        error: null,
        ok: true,
        successMessage: options?.successMessage ?? null,
      }),
  });

const mapEnterpriseRefresh = (workspaceId: string, notice: string) =>
  Command.map(
    (res: {
      readonly error: string | null;
      readonly ok: boolean;
      readonly registrationWarning?: string | null;
      readonly state: typeof EnterpriseBackendStateSchema.Type | null;
    }) =>
      AppMessage.EnterpriseStateHydrated({
        authoritative: true,
        error: res.ok ? null : res.error,
        notice: res.ok ? (res.registrationWarning ?? notice) : null,
        state: res.state,
        workspaceId,
      }),
  );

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

const makeLoadingPublicReview = (token: string) => ({
  decisions: [] as readonly SampleReviewDecision[],
  error: null as string | null,
  loading: true,
  posts: [] as readonly {
    readonly id: string;
    readonly platforms: readonly (
      | "x"
      | "instagram"
      | "facebook"
      | "linkedin"
      | "tiktok"
      | "youtube"
      | "threads"
      | "bluesky"
    )[];
    readonly scheduledAtLabel: string;
    readonly text: string;
    readonly title: string;
  }[],
  reviewBatchId: "",
  title: "Post Review",
  token,
});

const makeLoadingPublicConnect = (token: string) => ({
  allowedAdNetworks: [] as readonly ("meta" | "google")[],
  allowedPlatforms: [] as readonly (
    | "x"
    | "instagram"
    | "facebook"
    | "linkedin"
    | "tiktok"
    | "youtube"
    | "threads"
    | "bluesky"
  )[],
  connectedAdNetworks: [] as readonly ("meta" | "google")[],
  connectedPlatforms: [] as readonly (
    | "x"
    | "instagram"
    | "facebook"
    | "linkedin"
    | "tiktok"
    | "youtube"
    | "threads"
    | "bluesky"
  )[],
  error: null as string | null,
  label: "Client Connect",
  loading: true,
  token,
});

const makeLoadPublicReviewCmd = (token: string) =>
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

const makeLoadPublicConnectCmd = (token: string) =>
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
  );

const assignSafeRelativeRedirect = (redirectTarget: string | undefined): boolean => {
  if (
    redirectTarget !== undefined &&
    redirectTarget.startsWith("/") &&
    !redirectTarget.startsWith("//") &&
    typeof globalThis.window !== "undefined"
  ) {
    globalThis.window.location.assign(redirectTarget);

    return true;
  }

  return false;
};

interface AuthenticatedSessionInput {
  readonly billingEnabled: boolean | null;
  readonly clearAuthForm: boolean;
  readonly email: string;
  readonly githubEnabled: boolean;
  readonly googleEnabled: boolean;
  readonly name: string;
  readonly oauthProviders: OAuthProvidersStatus | null;
  readonly preserveActiveRoute: boolean;
  readonly sessions: readonly SampleUserSession[];
  readonly twoFactorEnabled: boolean;
  readonly userId: string;
  readonly workspaces: readonly SampleWorkspace[];
}

const buildAuthenticatedSessionTransition = (model: AppModel, input: AuthenticatedSessionInput) => {
  const nextAvatar = initialsOf(input.name);
  const mergedWorkspaces = input.workspaces.map((incoming) =>
    mergeHydratedWorkspace(
      input.userId,
      model.snapshot.workspaces.find((existing) => existing.id === incoming.id),
      incoming,
    ),
  );
  const routeSlug = input.preserveActiveRoute ? workspaceSlugOfRoute(model.route) : null;
  const savedSlug = input.preserveActiveRoute ? readDefaultWorkspaceSlug(undefined, "") : "";
  const matchedWorkspace =
    (routeSlug !== null
      ? mergedWorkspaces.find((ws) => ws.slug === routeSlug || ws.id === routeSlug)
      : undefined) ??
    (savedSlug.length > 0
      ? mergedWorkspaces.find((ws) => ws.slug === savedSlug || ws.id === savedSlug)
      : undefined) ??
    mergedWorkspaces[0];

  if (input.userId.length > 0) {
    identifyAppUser(input.userId, { email: input.email, name: input.name });
  }

  const redirectTarget =
    model.route._tag === "Login" || model.route._tag === "Signup"
      ? model.route.search.redirect
      : undefined;
  const planParam = model.route._tag === "Signup" ? model.route.search.plan : undefined;
  const authResetPatch = input.clearAuthForm
    ? {
        authError: null,
        authNotice: null,
        authPassword: "",
        authSubmitting: false,
        authTwoFactorCode: "",
        authTwoFactorRequired: false,
        isDemoMode: false,
      }
    : {};
  const sharedPatch = {
    ...authResetPatch,
    acctAvatarDraft: nextAvatar,
    acctEmailDraft: input.email,
    acctNameDraft: input.name,
    authStatus: "authenticated" as const,
    githubAuthEnabled: input.githubEnabled,
    googleAuthEnabled: input.googleEnabled,
    oauthProviders: input.oauthProviders,
    serverBillingEnabled: input.clearAuthForm
      ? (input.billingEnabled ?? model.serverBillingEnabled)
      : input.billingEnabled,
  };

  if (matchedWorkspace === undefined) {
    savePersistedSessionScope(input.userId, "");
    const noWsSnapshot: WorkspaceSnapshot = {
      account: {
        ...makeEmptyWorkspaceSnapshot({
          email: input.email,
          id: input.userId,
          name: input.name,
        }).account,
        mfaEnabled: input.twoFactorEnabled,
        sessions: [...input.sessions],
      },
      activeWorkspaceId: "",
      workspaces: [],
    };
    const patch = {
      ...sharedPatch,
      acctDefaultWorkspaceDraft: "",
      snapshot: noWsSnapshot,
    };

    if (assignSafeRelativeRedirect(redirectTarget)) {
      return { navCmd: null, patch };
    }

    const stayOnStandalone =
      input.preserveActiveRoute &&
      (model.route._tag === "OnboardingWelcome" ||
        model.route._tag === "Invite" ||
        model.route._tag === "OAuthConsent" ||
        model.route._tag === "Review" ||
        model.route._tag === "Connect");

    return {
      navCmd: stayOnStandalone
        ? null
        : AppNavigation.OnboardingWelcome.replace({
            search: planParam !== undefined ? { plan: planParam } : {},
          }).pipe(Command.asNoop),
      patch,
    };
  }

  setActiveBackendWorkspaceId(matchedWorkspace.id);
  savePersistedSessionScope(input.userId, matchedWorkspace.id);
  saveDefaultWorkspaceSlug(matchedWorkspace.slug);
  groupAppWorkspace(matchedWorkspace.id, {
    name: matchedWorkspace.name,
    planTier: matchedWorkspace.planTier,
  });

  const hydratedSnapshot: WorkspaceSnapshot = {
    account: {
      avatarInitials: nextAvatar,
      defaultWorkspaceSlug: matchedWorkspace.slug,
      email: input.email,
      githubConnected: false,
      githubHandle: "",
      googleConnected: false,
      googleEmail: "",
      id: input.userId,
      mfaEnabled: input.twoFactorEnabled,
      mfaRecoveryRemaining: input.twoFactorEnabled ? 10 : 0,
      name: input.name,
      notifications: model.snapshot.account.notifications,
      sessions: [...input.sessions],
    },
    activeWorkspaceId: matchedWorkspace.id,
    workspaces: [...mergedWorkspaces],
  };

  const hydratedComposerDraft =
    input.preserveActiveRoute && model.route._tag === "PublishPost"
      ? (() => {
          const targetPostId = model.route.params.postId;
          const foundPost = matchedWorkspace.posts.find((item) => item.id === targetPostId);

          return foundPost !== undefined
            ? postToDraft(foundPost)
            : makeDefaultComposerDraft(matchedWorkspace.connections);
        })()
      : makeDefaultComposerDraft(matchedWorkspace.connections);

  const patch = {
    ...sharedPatch,
    acctDefaultWorkspaceDraft: matchedWorkspace.slug,
    composerDraft: hydratedComposerDraft,
    snapshot: hydratedSnapshot,
    ...syncDraftsForWorkspace(matchedWorkspace),
  };

  if (assignSafeRelativeRedirect(redirectTarget)) {
    return { navCmd: null, patch };
  }

  const shouldNavigateToPublish =
    !input.preserveActiveRoute ||
    model.route._tag === "Index" ||
    model.route._tag === "WorkspaceIndex" ||
    model.route._tag === "Login" ||
    model.route._tag === "Signup";

  return {
    navCmd: shouldNavigateToPublish
      ? AppNavigation.Publish.replace({
          params: { workspace: matchedWorkspace.slug },
        }).pipe(Command.asNoop)
      : null,
    patch,
  };
};

const buildDismissTransition = (model: AppModel, stepBackFilter: boolean) => {
  if (
    stepBackFilter &&
    model.openFilterBarMenu === "filter" &&
    model.activeFilterCategory !== null
  ) {
    return {
      navCmd: null,
      patch: { activeFilterCategory: null, filterPopoverQuery: "" },
    };
  }

  if (model.activeModal !== "none") {
    return { navCmd: null, patch: { ...modalClosePatch, modalSubmitting: false } };
  }

  if (
    model.commandPaletteOpen ||
    model.identityMediaMenuOpen ||
    model.openFilterBarMenu !== null ||
    model.openRowMenuId !== null ||
    model.userMenuOpen ||
    model.workspaceMenuOpen ||
    model.welcomeHelpOpen
  ) {
    return { navCmd: null, patch: overlayClosePatch };
  }

  const inComposer = model.route._tag === "PublishNew" || model.route._tag === "PublishPost";
  if (inComposer) {
    const workspace = activeWorkspaceOf(model.snapshot);

    return {
      navCmd: AppNavigation.Publish.push({
        params: { workspace: workspace.slug },
        search: { view: model.publishViewMode },
      }).pipe(Command.asNoop),
      patch: { composerSavedNotice: null },
    };
  }

  if (isSettingsRoute(model.route)) {
    const workspace = activeWorkspaceOf(model.snapshot);

    return {
      navCmd: model.mobileMenuOpen
        ? null
        : AppNavigation.Publish.push({
            params: { workspace: workspace.slug },
            search: { view: model.publishViewMode },
          }).pipe(Command.asNoop),
      patch: { mobileMenuOpen: false },
    };
  }

  return null;
};

const SAVED_POST_STATUS_LABEL: Readonly<Record<"draft" | "inReview" | "scheduled", string>> = {
  draft: "Draft saved",
  inReview: "Sent for client review",
  scheduled: "Post scheduled",
};

const buildSavedPostTransition = (
  model: AppModel,
  draft: ComposerDraft,
  postId: string,
  status: "draft" | "inReview" | "scheduled",
  isRemote: boolean,
) => {
  const seq = model.nextSeq;
  const workspace = activeWorkspaceOf(model.snapshot);
  const existingPost = workspace.posts.find((item) => item.id === postId);
  // Preserve existing metadata (`linkedAdCampaignId`, `liveVerified`, `liveVerifiedNote`, `sortOrder`) on edit.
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

  const nextSnapshot = updateActiveWorkspace(model.snapshot, (ws) => {
    const exists = ws.posts.some((item) => item.id === postId);

    return {
      ...ws,
      posts: exists
        ? ws.posts.map((item) => (item.id === postId ? nextPost : item))
        : [nextPost, ...ws.posts],
    };
  });

  if (isRemote) {
    persistWorkspaceLocalMeta(nextSnapshot.account.id ?? "", activeWorkspaceOf(nextSnapshot));
  }

  const statusPhrase = SAVED_POST_STATUS_LABEL[status];
  const cmds = [
    ...(model.route._tag === "PublishNew"
      ? [
          AppNavigation.PublishPost.replace({
            params: { postId, workspace: workspace.slug },
          }).pipe(Command.asNoop),
        ]
      : []),
    ...(isRemote && workspace.id.length > 0
      ? [makeHydrateWorkspaceCmd(model, activeWorkspaceOf(nextSnapshot))]
      : []),
  ];

  return {
    cmds,
    patch: {
      composerDraft: { ...draft, editingPostId: postId },
      composerSavedNotice: `${statusPhrase}: "${nextPost.title}".`,
      nextSeq: seq + 1,
      snapshot: nextSnapshot,
      toasts: appendToast(model.toasts, seq, statusPhrase, "success", nextPost.title),
    },
  };
};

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
          ? makeLoadingPublicConnect(initialRoute.params.token)
          : null,
      publicReview:
        liveBrowser && initialRoute._tag === "Review"
          ? makeLoadingPublicReview(initialRoute.params.token)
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

    // Always hydrate runtime config + session on EVERY live non-demo entry route so self-hosted config works immediately.
    if (liveBrowser && !demoMode) {
      startupCommands.push(makeSessionHydrateCommand());
    }

    if (liveBrowser && initialRoute._tag === "Review") {
      startupCommands.push(makeLoadPublicReviewCmd(initialRoute.params.token));
    }

    if (liveBrowser && initialRoute._tag === "Connect") {
      startupCommands.push(makeLoadPublicConnectCmd(initialRoute.params.token));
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
        pealDomainUi.AcceptInvitation.make({
          input: {
            email: inviteEmail,
            invitationId: InvitationId.make(inviteSlug),
            userId: UserId.make(userId),
            workspaceId: WorkspaceId.make(targetWorkspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) =>
              AppMessage.InvitationAccepted({
                error: formatDomainUiFailure(failure),
                ok: false,
                workspaceId: targetWorkspaceId,
              }),
            onSuccess: () =>
              AppMessage.InvitationAccepted({
                error: null,
                ok: true,
                workspaceId: targetWorkspaceId,
              }),
          }),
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
          pealDomainUi.ApproveAdChange.make({
            input: {
              adAccountId: AdAccountId.make(account.id),
              proposalId: AdChangeProposalId.make(proposalId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ successMessage: "Change Sheet approved" })),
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

      if (
        ($.model.route._tag === "Login" || $.model.route._tag === "Signup") &&
        $.model.pendingOAuthQuery.length > 0
      ) {
        identifyAppUser(userId, { email: resolvedEmail, name: resolvedName });

        return $.evolve({
          acctAvatarDraft: initialsOf(resolvedName),
          acctEmailDraft: resolvedEmail,
          acctNameDraft: resolvedName,
          authStatus: "authenticated" as const,
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          oauthProviders,
          serverBillingEnabled: billingEnabled,
        }).run(
          ContinueOAuthAuthorizeCommand.make({ oauthQuery: $.model.pendingOAuthQuery }).pipe(
            mapRemoteAction(),
          ),
        );
      }

      const { navCmd, patch } = buildAuthenticatedSessionTransition($.model, {
        billingEnabled,
        clearAuthForm: false,
        email: resolvedEmail,
        githubEnabled,
        googleEnabled,
        name: resolvedName,
        oauthProviders,
        preserveActiveRoute: true,
        sessions,
        twoFactorEnabled,
        userId,
        workspaces,
      });

      return navCmd !== null ? $.evolve(patch).run(navCmd) : $.evolve(patch);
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
          pealDomainUi.CancelSubscription.make({
            input: {
              cancelImmediately: false,
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
      $.evolve({ ...filterClosePatch, auditCategory: category }),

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
      $.evolve({ ...filterClosePatch, connectionsHealthFilter: filter }),

    ChangedConnectionsPlatformFilter: ($, { filter }) =>
      $.evolve({ ...filterClosePatch, connectionsPlatformFilter: filter }),

    ChangedConnectionsSearch: ($, { query }) => $.evolve({ connectionsSearch: query }),

    ChangedConnectionsSort: ($, { sort }) => $.evolve({ connectionsSort: sort }),

    ChangedDeleteAccountConfirm: ($, { value }) => $.evolve({ deleteAccountConfirm: value }),

    ChangedDeleteAccountPassword: ($, { value }) => $.evolve({ deleteAccountPassword: value }),

    ChangedDeleteWorkspacePhrase: ($, { value }) => $.evolve({ deleteWorkspacePhrase: value }),

    ChangedDeleteWorkspaceSlug: ($, { value }) => $.evolve({ deleteWorkspaceSlugConfirm: value }),

    ChangedDevLogKindFilter: ($, { filter }) =>
      $.evolve({ ...filterClosePatch, devLogKindFilter: filter }),

    ChangedDevLogSearch: ($, { query }) => $.evolve({ devLogSearch: query }),

    ChangedDevLogSort: ($, { sort }) => $.evolve({ devLogSort: sort }),

    ChangedDevLogStatusFilter: ($, { filter }) =>
      $.evolve({ ...filterClosePatch, devLogStatusFilter: filter }),

    ChangedFilterPopoverQuery: ($, { query }) => $.evolve({ filterPopoverQuery: query }),

    ChangedInviteEmail: ($, { email }) => $.evolve({ inviteEmail: email }),

    ChangedInviteRole: ($, { role }) => $.evolve({ inviteRole: role }),

    ChangedMcpClientTab: ($, { client }) => $.evolve({ copiedFieldId: null, mcpClientTab: client }),

    ChangedMediaFilter: ($, { filter }) => $.evolve({ ...filterClosePatch, mediaFilter: filter }),

    ChangedMediaLayout: ($, { layout }) => $.evolve({ mediaLayout: layout }),

    ChangedMediaSearch: ($, { query }) => $.evolve({ mediaSearch: query }),

    ChangedMediaSort: ($, { sort }) => $.evolve({ mediaSort: sort }),

    ChangedMembersRoleFilter: ($, { filter }) =>
      $.evolve({ ...filterClosePatch, membersRoleFilter: filter }),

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
            }).pipe(mapRemoteAction({ successMessage: "Redirecting to Stripe Checkout…" })),
          );
        }

        if (tier === "free") {
          return $.evolve({ nextSeq: seq + 1 }).run(
            pealDomainUi.CancelSubscription.make({
              input: {
                cancelImmediately: false,
                workspaceId: WorkspaceId.make(workspace.id),
              },
            }).pipe(
              matchDomainAction({ successMessage: "Subscription set to cancel at period end" }),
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
      $.evolve({ ...filterClosePatch, publishPlatformFilter: filter }),

    ChangedPublishSearchQuery: ($, { query }) => $.evolve({ publishSearchQuery: query }),

    ChangedPublishSort: ($, { sort }) => $.evolve({ publishSort: sort }),

    ChangedPublishStatusFilter: ($, { filter }) =>
      $.evolve({ ...filterClosePatch, publishStatusFilter: filter }),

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
        commands.push(makeLoadPublicReviewCmd(route.params.token));
      }

      if (liveBrowser && !nextIsDemo && route._tag === "Connect") {
        commands.push(makeLoadPublicConnectCmd(route.params.token));
      }

      const nextState = $.evolve({
        acctAvatarDraft: account.avatarInitials,
        acctDefaultWorkspaceDraft: account.defaultWorkspaceSlug,
        acctEmailDraft: account.email,
        acctNameDraft: account.name,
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
        ...filterClosePatch,
        hoveredChartIndex: null,
        identityMediaMenuOpen: false,
        isDemoMode: nextIsDemo,
        mobileMenuOpen: false,
        openRowMenuId: null,
        ...(liveBrowser && route._tag === "Review"
          ? { publicReview: makeLoadingPublicReview(route.params.token) }
          : {}),
        ...(liveBrowser && route._tag === "Connect"
          ? { publicConnect: makeLoadingPublicConnect(route.params.token) }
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
          pealDomainUi.ConfigureXGuardrail.make({
            input: {
              mode,
              monthlyCapCents: workspace.xMonthlyCapCents,
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
      $.evolve({ ...filterClosePatch, auditCategory: "all" as const, auditSearch: "" }),

    ClearedConnectionsFilters: ($) =>
      $.evolve({
        ...filterClosePatch,
        connectionsHealthFilter: "all" as const,
        connectionsPlatformFilter: "all" as const,
        connectionsSearch: "",
      }),

    ClearedDevLogFilters: ($) =>
      $.evolve({
        ...filterClosePatch,
        devLogKindFilter: "all" as const,
        devLogSearch: "",
        devLogStatusFilter: "all" as const,
      }),

    ClearedMediaFilters: ($) =>
      $.evolve({ ...filterClosePatch, mediaFilter: "all" as const, mediaSearch: "" }),

    ClearedMembersFilters: ($) =>
      $.evolve({ ...filterClosePatch, membersRoleFilter: "all" as const, membersSearch: "" }),

    ClearedPublishFilters: ($) =>
      $.evolve({
        ...filterClosePatch,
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
      const transition = buildDismissTransition($.model, false);
      if (transition === null) {
        return $.model;
      }

      return transition.navCmd !== null
        ? $.evolve(transition.patch).run(transition.navCmd)
        : $.evolve(transition.patch);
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
        pealDomainUi.ConfigureXGuardrail.make({
          input: {
            mode: workspace.xBillingMode,
            monthlyCapCents: cents,
            workspaceId: WorkspaceId.make(workspace.id),
          },
        }).pipe(
          matchDomainAction({
            rollbackSnapshot: $.model.snapshot,
            successMessage: `Monthly X cap saved (${formatUsdCents(cents)})`,
          }),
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
          }).pipe(mapRemoteAction({ successMessage: `Redirecting to ${network} Ads OAuth…` })),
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
            }).pipe(mapRemoteAction({ successMessage: `Redirecting to ${platform} OAuth…` })),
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
          }).pipe(mapRemoteAction({ successMessage: `Redirecting to ${platform} OAuth…` })),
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
          pealDomainUi.ProposeAdChange.make({
            input: {
              adAccountId: AdAccountId.make(metaAccount.id),
              campaignId: null,
              currentValue: "$0/day",
              estimatedDailySpendDeltaCents: 5000,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              linkedPostId: PostId.make(post.id),
              network: "meta",
              proposalId: AdChangeProposalId.make(nextOpaqueId("prop")),
              proposedDailyBudgetCents: 5000,
              proposedValue: "$50/day · 5 days",
              rationale: `Boost organic post "${post.title}" for 5 days at $50/day ($250 cap) within workspace Meta Ads spend ceilings.`,
              targetRef: `adset_boost_${post.id}`,
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ successMessage: "Boost Change Sheet proposed" })),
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
        const endpointId = WebhookEndpointId.make(nextOpaqueId("wh"));
        const secret = generateClientWebhookSecret();

        return $.evolve({ modalSubmitting: true }).run(
          pealDomainUi.RegisterWebhookEndpoint.make({
            input: {
              endpointId,
              events: [...events],
              secret: Redacted.make(secret),
              url,
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) =>
                AppMessage.RemoteWebhookCreated({
                  endpointId: "",
                  error: formatDomainUiFailure(failure),
                  events: [],
                  ok: false,
                  secret: "",
                  url,
                }),
              onSuccess: (res) =>
                AppMessage.RemoteWebhookCreated({
                  endpointId: res.reply.endpointId,
                  error: null,
                  events: [...events],
                  ok: true,
                  secret,
                  url,
                }),
            }),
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
          pealDomainUi.DeleteMediaAsset.make({
            input: {
              mediaId: MediaAssetId.make(assetId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
            mapEnterpriseRefresh(workspace.id, "OAuth application deleted"),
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
          pealDomainUi.CancelPost.make({
            input: {
              postId: PostId.make(postId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          pealDomainUi.RevokeWebhookEndpoint.make({
            input: {
              endpointId: WebhookEndpointId.make(webhookId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          pealDomainUi.DisconnectAdAccount.make({
            input: {
              adAccountId: AdAccountId.make(accountId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          pealDomainUi.DisconnectSocialAccount.make({
            input: {
              socialAccountId: SocialAccountId.make(connectionId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          }).pipe(mapRemoteAction({ rollbackSnapshot: $.model.snapshot })),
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
      const { navCmd, patch } = buildAuthenticatedSessionTransition($.model, {
        billingEnabled,
        clearAuthForm: true,
        email: resolvedEmail,
        githubEnabled,
        googleEnabled,
        name: resolvedName,
        oauthProviders,
        preserveActiveRoute: false,
        sessions,
        twoFactorEnabled,
        userId: resolvedUserId,
        workspaces,
      });

      return navCmd !== null ? $.evolve(patch).run(navCmd) : $.evolve(patch);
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
          pealDomainUi.EraseWorkspace.make({
            input: { workspaceId: WorkspaceId.make(workspace.id) },
          }).pipe(
            Command.match({
              onFailure: (failure) =>
                AppMessage.WorkspaceErasedRemote({
                  error: formatDomainUiFailure(failure),
                  ok: false,
                  workspaceId: workspace.id,
                }),
              onSuccess: () =>
                AppMessage.WorkspaceErasedRemote({
                  error: null,
                  ok: true,
                  workspaceId: workspace.id,
                }),
            }),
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
      const liveMode = isLiveMutating($.model);
      const invitationId = liveMode ? nextOpaqueId("inv") : `inv_${String(seq)}`;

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
              id: invitationId,
              role,
              sentAt: "Just now",
            },
            ...ws.invitations,
          ],
        })),
        toasts: appendToast($.model.toasts, seq, `Invitation sent to ${email}`, "success"),
      });

      if (liveMode) {
        return next.run(
          pealDomainUi.InviteMember.make({
            input: {
              email,
              invitationId: InvitationId.make(invitationId),
              role,
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
        authPassword: "",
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
        }).pipe(mapRemoteAction({ successMessage: "Opening Stripe Billing Portal…" })),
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
      if (!ok || postId.length === 0) {
        const seq = $.model.nextSeq;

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

      const { cmds, patch } = buildSavedPostTransition($.model, draft, postId, status, true);

      return cmds.length > 0 ? $.evolve(patch).run(...cmds) : $.evolve(patch);
    },

    PressedEscape: ($) => {
      const transition = buildDismissTransition($.model, true);
      if (transition === null) {
        return $.model;
      }

      return transition.navCmd !== null
        ? $.evolve(transition.patch).run(transition.navCmd)
        : $.evolve(transition.patch);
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
          }).pipe(mapRemoteAction({ successMessage: `Redirecting to ${found.platform} OAuth…` })),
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
            mapRemoteAction({
              rollbackSnapshot: $.model.snapshot,
              successMessage: "Review decision recorded",
            }),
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
          pealDomainUi.RejectAdChange.make({
            input: {
              proposalId: AdChangeProposalId.make(proposalId),
              reason: "Rejected by workspace owner",
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
        );
      }

      return next;
    },

    RemoteActionCompleted: ($, { error, ok, rollbackSnapshot, successMessage }) => {
      const seq = $.model.nextSeq;
      const workspace = activeWorkspaceOf($.model.snapshot);

      if (!ok) {
        if (rollbackSnapshot !== undefined && isLiveMutating($.model)) {
          persistWorkspaceLocalMeta(
            rollbackSnapshot.account.id ?? "",
            activeWorkspaceOf(rollbackSnapshot),
          );
        }

        return $.evolve({
          authError:
            $.model.route._tag === "Invite" ? (error ?? "Request failed") : $.model.authError,
          authSubmitting: false,
          modalSubmitting: false,
          nextSeq: seq + 1,
          ...(rollbackSnapshot !== undefined ? { snapshot: rollbackSnapshot } : {}),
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
          pealDomainUi.RemoveMember.make({
            input: {
              userId: UserId.make(memberId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          pealDomainUi.RemovePaymentMethod.make({
            input: { workspaceId: WorkspaceId.make(workspace.id) },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          }).pipe(mapRemoteAction({ rollbackSnapshot: $.model.snapshot })),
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
            mapRemoteAction({ rollbackSnapshot: $.model.snapshot }),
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
            mapEnterpriseRefresh(workspace.id, "API key revoked"),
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
          pealDomainUi.RevokeInvitation.make({
            input: {
              invitationId: InvitationId.make(invitationId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
            mapEnterpriseRefresh(workspace.id, "OAuth application revoked"),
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
            mapRemoteAction({ rollbackSnapshot: $.model.snapshot }),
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
          pealDomainUi.RollbackAdChange.make({
            input: {
              proposalId: AdChangeProposalId.make(proposalId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          }).pipe(mapRemoteAction({ rollbackSnapshot: $.model.snapshot })),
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
          pealDomainUi.ConfigureAdAccountWrites.make({
            input: {
              adAccountId: AdAccountId.make(accountId),
              dailyBudgetCapCents,
              enableWrites: account.status === "writesApproved",
              monthlySpendCeilingCents,
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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

      const postId = draft.editingPostId ?? `post_custom_${String($.model.nextSeq)}`;
      const { cmds, patch } = buildSavedPostTransition($.model, draft, postId, status, false);

      return cmds.length > 0 ? $.evolve(patch).run(...cmds) : $.evolve(patch);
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
          }).pipe(mapEnterpriseRefresh(workspace.id, "SAML SSO configuration saved")),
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

      if (
        slugChanged &&
        (nextSlug === "demo" ||
          $.model.snapshot.workspaces.some((ws) => ws.id !== current.id && ws.slug === nextSlug))
      ) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            nextSlug === "demo"
              ? 'The "demo" workspace URL slug is reserved'
              : `Workspace URL /${nextSlug} is already in use`,
            "danger",
          ),
        });
      }

      let toastMessage = "Workspace settings updated";

      if (nameChanged && !slugChanged && !logoChanged) {
        toastMessage = "Workspace name updated";
      } else if (slugChanged && !nameChanged && !logoChanged) {
        toastMessage = `Workspace URL updated to /${nextSlug}`;
      } else if (logoChanged && !nameChanged && !slugChanged) {
        toastMessage = "Workspace logo updated";
      }

      const updateDefaultSlug =
        slugChanged && $.model.snapshot.account.defaultWorkspaceSlug === current.slug;
      const updatedSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        logoColor: nextLogoColor,
        logoInitials: nameChanged ? initialsOf(nextName) : ws.logoInitials,
        name: nextName,
        slug: nextSlug,
      }));
      const nextSnapshot = updateDefaultSlug
        ? {
            ...updatedSnapshot,
            account: {
              ...updatedSnapshot.account,
              defaultWorkspaceSlug: nextSlug,
            },
          }
        : updatedSnapshot;

      if (isLiveMutating($.model)) {
        persistWorkspaceLocalMeta(nextSnapshot.account.id ?? "", activeWorkspaceOf(nextSnapshot));
        if (updateDefaultSlug) {
          saveDefaultWorkspaceSlug(nextSlug);
        }
      }

      const nextState = $.evolve({
        ...(updateDefaultSlug && $.model.acctDefaultWorkspaceDraft === current.slug
          ? { acctDefaultWorkspaceDraft: nextSlug }
          : {}),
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

      if (isLiveMutating($.model) && (nameChanged || slugChanged)) {
        commands.push(
          pealDomainUi.RenameWorkspace.make({
            input: {
              name: nextName,
              slug: nextSlug,
              timeZone: TimeZone.make(current.timezone),
              workspaceId: WorkspaceId.make(current.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          pealDomainUi.RenameWorkspace.make({
            input: {
              name: workspace.name,
              timeZone: TimeZone.make($.model.wsTimezoneDraft),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
        }).pipe(mapRemoteAction({ successMessage: `Redirecting to ${network} Ads OAuth…` })),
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
        }).pipe(mapRemoteAction()),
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
          }).pipe(mapRemoteAction()),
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
          pealDomainUi.ConfigureAdAccountWrites.make({
            input: {
              adAccountId: AdAccountId.make(accountId),
              dailyBudgetCapCents: account.dailyBudgetCapCents,
              enableWrites,
              monthlySpendCeilingCents: account.monthlySpendCeilingCents,
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
            mapEnterpriseRefresh(
              workspace.id,
              enabled ? "SAML 2.0 SSO enabled" : "SAML 2.0 SSO disabled",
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
        return $.evolve({ nextSeq: seq + 1 }).run(
          ToggleScimCommand.make({ enabled, workspaceId: workspace.id }).pipe(
            mapEnterpriseRefresh(
              workspace.id,
              enabled ? "SCIM directory sync enabled" : "SCIM directory sync paused",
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
          pealDomainUi.SetXAnalyticsOptIn.make({
            input: {
              enabled,
              socialAccountId: SocialAccountId.make(connectionId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
          pealDomainUi.ChangeMemberRole.make({
            input: {
              role,
              userId: UserId.make(memberId),
              workspaceId: WorkspaceId.make(workspace.id),
            },
          }).pipe(matchDomainAction({ rollbackSnapshot: $.model.snapshot })),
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
  view: renderAppView,
});
