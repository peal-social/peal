import { cx, pealButton, pealScrim, pealStandaloneCard, pealToastStack } from "@peal/ui/app";
import * as Array from "effect/Array";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { isLiveBrowserSession } from "../../api/PealBackendClient.ts";
import {
  authScreenView,
  inviteAcceptView,
  oAuthConsentView,
} from "../../features/auth/AuthViews.ts";
import { onboardingWelcomeView } from "../../features/onboarding/OnboardingWelcomeView.ts";
import { chooseAccountView } from "../../features/review/ChooseAccountView.ts";
import { clientConnectView } from "../../features/review/ClientConnectView.ts";
import { externalReviewView } from "../../features/review/ExternalReviewView.ts";
import type { ReviewMediaItem } from "../../features/review/PostVersions.ts";
import type { ReviewPart, ReviewTarget } from "../../state/ReviewContent.ts";
import { findWorkspaceByAddress } from "../../state/WorkspaceAddress.ts";
import type { SamplePost, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { workspaceAddressOfRoute } from "../AppHelpers.ts";
import type { AppModel } from "../handlers/shared.ts";
import { AppMessage, isLiveMutating, AccountChoiceState } from "../handlers/shared.ts";
import { renderWorkspaceModals } from "./AppWorkspaceRouter.ts";

const renderAuthView = (h: Html.H<AppMessage>, model: AppModel) => {
  const live = isLiveBrowserSession();

  return authScreenView(h, {
    authEmail: model.authEmail,
    authError: model.authError,
    authName: model.authName,
    authNotice: model.authNotice,
    authPassword: model.authPassword,
    authSamlDomain: model.authSamlDomain,
    authSubmitting: model.authSubmitting,
    authTermsAccepted: model.authTermsAccepted,
    githubEnabled: !live || model.githubAuthEnabled,
    googleEnabled: !live || model.googleAuthEnabled,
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
    onToggleAuthTermsAccepted: AppMessage.ToggledAuthTermsAccepted(),
    onToggleTwoFactorBackup: AppMessage.ToggledTwoFactorBackupMode(),
    onToggleTwoFactorTrustDevice: AppMessage.ToggledTwoFactorTrustDevice(),
    serverBillingEnabled: model.serverBillingEnabled,
    showCloudTermsNotice: model.serverBillingEnabled === true,
    twoFactorCode: model.authTwoFactorCode,
    twoFactorRequired: model.authTwoFactorRequired,
    twoFactorTrustDevice: model.authTwoFactorTrustDevice,
    twoFactorUseBackup: model.authTwoFactorUseBackup,
  });
};

const renderOAuthView = (
  h: Html.H<AppMessage>,
  model: AppModel,
  search: {
    readonly client_id?: string | undefined;
    readonly consent_code?: string | undefined;
    readonly scope?: string | undefined;
  },
) => {
  const details = model.oauthConsentDetails;
  const scopes = (search.scope ?? "").split(/\s+/u).filter((scope) => scope.length > 0);

  return oAuthConsentView(h, {
    clientId: search.client_id ?? "",
    details,
    error: model.authError,
    onApprove: AppMessage.SubmittedOAuthConsent({ accept: true }),
    onDeny: AppMessage.SubmittedOAuthConsent({ accept: false }),
    onSelectWorkspace: (workspaceId) => AppMessage.SelectedOAuthConsentWorkspace({ workspaceId }),
    scopes: details?.scopes ?? scopes,
    selectedWorkspaceId: model.oauthConsentWorkspaceId,
    submitting: model.authSubmitting,
    workspaces: (details?.workspaceIds ?? []).map((id) => ({
      id,
      name: model.snapshot.workspaces.find((workspace) => workspace.id === id)?.name ?? id,
    })),
  });
};

const renderOnboardingView = (
  h: Html.H<AppMessage>,
  model: AppModel,
  selectedPlan: string | null,
) => {
  const { account } = model.snapshot;
  const needsWorkspaceName = isLiveMutating(model) && model.snapshot.workspaces.length === 0;

  return onboardingWelcomeView(h, {
    email: account.email,
    ...(needsWorkspaceName
      ? {
          onChangeWorkspaceName: (name: string) =>
            AppMessage.ChangedOnboardingWorkspaceName({ name }),
          onDeleteAccount: AppMessage.OpenedModal({ modal: "deleteAccount" }),
          workspaceName: model.onboardingWorkspaceName,
        }
      : {}),
    onSelectAgency: AppMessage.SelectedOnboardingRole({ role: "agency" }),
    onSelectCreator: AppMessage.SelectedOnboardingRole({ role: "creator" }),
    onSwitchAccount: AppMessage.SwitchedWelcomeAccount(),
    selectedPlan,
    submitting: model.modalSubmitting,
    switchAccountNotice: model.welcomeSwitchNotice,
  });
};

const mapPublicReviewPost = (
  post: NonNullable<AppModel["publicReview"]>["posts"][number],
  index: number,
): SamplePost => ({
  dayOfWeek: "Mon",
  draftPreservedOnFailure: false,
  failureReason: null,
  firstComment: post.firstComment ?? "",
  id: post.id,
  instagramFormat: "feed",
  linkedAdCampaignId: null,
  liveVerified: false,
  liveVerifiedNote: null,
  mediaIds: [...(post.parts?.[0]?.mediaIds ?? [])],
  platforms: [...post.platforms],
  ...(post.scheduledAt !== undefined ? { scheduledAt: post.scheduledAt } : {}),
  scheduledAtLabel: post.scheduledAtLabel,
  sortOrder: index + 1,
  status: "inReview",
  ...(post.targetFirstComments !== undefined && post.targetFirstComments.length > 0
    ? { targetFirstComments: [...post.targetFirstComments] }
    : {}),
  ...(post.targetIdByKey !== undefined ? { targetIdByKey: { ...post.targetIdByKey } } : {}),
  text: post.text,
  threadFollowUp: post.parts?.[1]?.text ?? "",
  tiktokMode: "directPost",
  title: post.title,
  xOverrideText: post.xOverrideText ?? "",
  ...(post.xReplyRemoved === true ? { xReplyRemoved: true } : {}),
  ...(post.xThreadFollowUpOverride !== undefined
    ? { xThreadFollowUpOverride: post.xThreadFollowUpOverride }
    : {}),
});

const buildPublicReviewLookups = (publicRev: NonNullable<AppModel["publicReview"]>) => {
  const postPartsById: Record<string, readonly ReviewPart[]> = {};
  const postTargetsById: Record<string, readonly ReviewTarget[]> = {};
  const postXPartsById: Record<string, readonly ReviewPart[]> = {};
  const postMediaById: Record<string, readonly ReviewMediaItem[]> = {};

  for (const post of publicRev.posts) {
    if (post.parts !== undefined && post.parts.length > 0) {
      postPartsById[post.id] = post.parts;
    }
    if (post.targets !== undefined) {
      postTargetsById[post.id] = post.targets;
    }
    if (post.xOverrideParts !== undefined && post.xOverrideParts.length > 0) {
      postXPartsById[post.id] = post.xOverrideParts;
    }
    if (post.media !== undefined && post.media.length > 0) {
      postMediaById[post.id] = post.media;
    }
  }

  return { postMediaById, postPartsById, postTargetsById, postXPartsById };
};

const renderReviewView = (
  h: Html.H<AppMessage>,
  model: AppModel,
  workspace: SampleWorkspace,
  token: string,
) => {
  const publicRev = model.publicReview;
  const reviewPosts: readonly SamplePost[] =
    publicRev !== null ? publicRev.posts.map(mapPublicReviewPost) : workspace.posts;
  const publicReviewExtras =
    publicRev !== null
      ? {
          ...buildPublicReviewLookups(publicRev),
          error: publicRev.error,
          loading: publicRev.loading,
          unavailablePostIds: publicRev.posts
            .filter((post) => post.contentDigest === undefined)
            .map((post) => post.id),
        }
      : {};

  return externalReviewView(h, {
    commentDrafts: model.reviewCommentDrafts,
    decisions: publicRev !== null ? publicRev.decisions : workspace.reviewDecisions,
    mediaAssets: workspace.mediaAssets,
    onChangeComment: (postId, comment) => AppMessage.ChangedReviewComment({ comment, postId }),
    onChangeReviewerName: (name) => AppMessage.ChangedReviewerName({ name }),
    onRecordDecision: (postId, decision) => AppMessage.RecordedReviewDecision({ decision, postId }),
    ...publicReviewExtras,
    posts: reviewPosts,
    reviewerName: model.reviewerName,
    showLegalLinks: model.serverBillingEnabled === true,
    token,
    title: publicRev !== null ? publicRev.title : `Review for ${workspace.name}`,
  });
};

const renderConnectView = (
  h: Html.H<AppMessage>,
  model: AppModel,
  workspace: SampleWorkspace,
  token: string,
) => {
  const publicConn = model.publicConnect;

  return clientConnectView(h, {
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
    showCloudLegalLinks: model.serverBillingEnabled === true,
    token,
    workspaceName: publicConn !== null ? publicConn.label : workspace.name,
  });
};

const renderChooseAccountView = (h: Html.H<AppMessage>, model: AppModel) =>
  AccountChoiceState.match(model.accountChoice, {
    ChoosingAccount: ({ choice, connectingId, error }) =>
      chooseAccountView(h, {
        choice,
        connectingId,
        error,
        onCancel: AppMessage.CancelledAccountChoice(),
        onChoose: (externalAccountId) => AppMessage.ChoseAccount({ externalAccountId }),
      }),
    LoadingAccounts: () => renderSessionLoading(h),
    AccountsUnavailable: ({ error }) =>
      pealStandaloneCard(h, {
        description: error,
        markIdPrefix: "choose-account-error-mark",
        title: "Peal couldn't load your accounts",
      }),
  });

/** Invitation links carry the workspace's name. Older ones don't. */
const inviteWorkspaceLabel = (name: string | undefined): string =>
  name === undefined || name.trim().length === 0 ? "a workspace on Peal" : name;

const renderSessionLoading = (h: Html.H<AppMessage>) =>
  h.main
    .class("flex min-h-dvh items-center justify-center bg-ui-bg-subtle text-ui-fg-muted")
    .children(h.h1.attr("role", "status").class("txt-small").children("Loading…"));

const renderSessionErrorCard = (h: Html.H<AppMessage>, error: string) =>
  pealStandaloneCard(h, {
    children: [
      pealButton(h, {
        children: ["Try again"],
        className: "w-full",
        onPress: AppMessage.RetriedSessionCheck(),
        size: "lg",
      }),
    ],
    description: error,
    markIdPrefix: "session-error-mark",
    title: "Peal couldn't load your workspace",
  });

const renderNotFoundCard = (h: Html.H<AppMessage>) =>
  pealStandaloneCard(h, {
    children: [
      pealButton(h, {
        children: ["Go to sign in"],
        className: "w-full",
        onPress: AppMessage.NavigatedToLogin(),
        size: "lg",
      }),
    ],
    description: "Check the address, or sign in to open your workspace.",
    markIdPrefix: "not-found-mark",
    title: "This page doesn't exist",
  });

/**
 * The address names a workspace this person isn't in. One that hasn't loaded has its ID as its slug,
 * so as long as there is one, the address may still be its own.
 */
const isUnknownWorkspaceAddress = (model: AppModel): boolean => {
  const address = workspaceAddressOfRoute(model.route);
  const { workspaces } = model.snapshot;

  return (
    address !== null &&
    isLiveBrowserSession() &&
    !model.isDemoMode &&
    model.authStatus === "authenticated" &&
    Array.isReadonlyArrayNonEmpty(workspaces) &&
    workspaces.every(({ id, slug }) => slug !== id) &&
    findWorkspaceByAddress(workspaces, address) === undefined
  );
};

const renderUnknownWorkspaceCard = (h: Html.H<AppMessage>, workspace: SampleWorkspace) =>
  pealStandaloneCard(h, {
    children: [
      pealButton(h, {
        children: [`Open ${workspace.name}`],
        className: "w-full",
        onPress: AppMessage.NavigatedToSection({ section: "overview" }),
        size: "lg",
      }),
    ],
    description: "Check the address, or ask a member to invite you.",
    markIdPrefix: "unknown-workspace-mark",
    title: "You're not in this workspace",
  });

/** What a live page shows until its session is known to be good, or `null` once it is. */
const renderSessionCard = (h: Html.H<AppMessage>, model: AppModel) => {
  if (!isLiveBrowserSession() || model.isDemoMode) {
    return null;
  }

  if (model.authStatus === "checking") {
    return renderSessionLoading(h);
  }

  // Signed out on a workspace page: the login page is on its way, and there is no workspace to show.
  if (model.authStatus === "unauthenticated") {
    return model.route._tag === "NotFound" ? renderNotFoundCard(h) : renderAuthView(h, model);
  }

  return model.authStatus === "error"
    ? renderSessionErrorCard(h, model.sessionError ?? "Check your connection and try again.")
    : null;
};

/**
 * Renders standalone routes (`Login`, `Signup`, `OAuthConsent`, `Invite`, `OnboardingWelcome`,
 * `Review`, `Connect`, `ChooseAccount`) and the live auth-check loading/error screens outside `appShell`.
 * Returns `null` when the active route should render inside the main workspace shell.
 */
export const renderStandaloneView = (
  h: Html.H<AppMessage>,
  model: AppModel,
  workspace: SampleWorkspace,
  isDark: boolean,
) => {
  const { account } = model.snapshot;
  const { route } = model;
  const wrap = <C extends View.Children<AppMessage>>(...body: C) =>
    h.div.class(cx("min-h-dvh", isDark && "dark")).children(
      ...body,
      pealToastStack(h, {
        onDismiss: (id) => AppMessage.DismissedToast({ id }),
        toasts: model.toasts,
      }),
    );

  if (route._tag === "Login" || route._tag === "Signup") {
    return wrap(renderAuthView(h, model));
  }

  if (route._tag === "Invite") {
    return wrap(
      inviteAcceptView(h, {
        authenticated: model.authStatus === "authenticated" && account.email.length > 0,
        error: model.authError,
        onAccept: AppMessage.AcceptedInvitation(),
        onGoToLogin: AppMessage.NavigatedToLogin(),
        onSignOut: AppMessage.SignedOut(),
        showLegalLinks: model.serverBillingEnabled === true,
        submitting: model.authSubmitting,
        userEmail: account.email,
        workspaceLabel: inviteWorkspaceLabel(route.search.name),
      }),
    );
  }

  if (route._tag === "OnboardingWelcome") {
    return wrap(
      renderOnboardingView(h, model, route.search.plan ?? null),
      pealScrim(h, { open: model.activeModal !== "none" }),
      renderWorkspaceModals(h, {
        model,
        runtimeHostPrefix: "",
        runtimeMcpUrl: "",
        workspace,
      }),
    );
  }

  if (route._tag === "Review") {
    return wrap(renderReviewView(h, model, workspace, route.params.token));
  }

  if (route._tag === "Connect") {
    return wrap(renderConnectView(h, model, workspace, route.params.token));
  }

  if (route._tag === "ChooseAccount") {
    return wrap(renderChooseAccountView(h, model));
  }

  const sessionCard = renderSessionCard(h, model);
  if (sessionCard !== null) {
    return wrap(sessionCard);
  }

  // After the session cards: the page can't load the request or allow access without a session.
  if (route._tag === "OAuthConsent") {
    return wrap(renderOAuthView(h, model, route.search));
  }

  if (isUnknownWorkspaceAddress(model)) {
    return wrap(renderUnknownWorkspaceCard(h, workspace));
  }

  return null;
};
