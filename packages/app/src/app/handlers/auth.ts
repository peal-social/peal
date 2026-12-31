import { initialsOf } from "@peal/ui/app";
import * as Array from "effect/Array";
import { Command } from "effect/ui";
import type { BrowserSessionState } from "../../api/PealBackendClient.ts";
import { isLiveBrowserSession, setActiveBackendWorkspaceId } from "../../api/PealBackendClient.ts";
import { makeDefaultComposerDraft } from "../../features/composer/ComposerView.ts";
import { clearAnalyticsConsentRecord } from "../../persistence/AppPersistence.ts";
import {
  clearAllUserPersistence,
  clearPersistedSessionScope,
  clearUserPersistence,
  readDefaultWorkspaceSlug,
  readPersistedSessionScope,
  readPersistedSessionWorkspaceId,
  saveDefaultWorkspaceSlug,
  saveOnboardingRole,
  savePersistedSessionScope,
  savePlanIntent,
} from "../../persistence/AppPersistence.ts";
import type { AppRoute } from "../../routes.ts";
import { findWorkspaceByAddress, workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import type { WorkspaceSnapshot } from "../../state/WorkspaceData.ts";
import { makeEmptyWorkspaceSnapshot } from "../../state/WorkspaceData.ts";
import {
  groupAppWorkspace,
  identifyAppUser,
  resetPostHogOnSignOut,
} from "../../telemetry/PostHogClient.ts";
import type { AuthenticatedBundleResult } from "../AppCommands.ts";
import {
  AcceptInvitationCommand,
  ConfirmTwoFactorSetupCommand,
  ContinueOAuthAuthorizeCommand,
  DeleteUserAccountCommand,
  RegenerateBackupCodesCommand,
  RevokeAccountSessionCommand,
  RevokeOtherAccountSessionsCommand,
  SignOutSessionCommand,
  StartSocialAuthCommand,
  SubmitEmailAuthCommand,
  SubmitOAuthConsentCommand,
  SubmitSamlSsoCommand,
  ToggleAccountTwoFactorCommand,
  UpdateAccountProfileCommand,
  VerifyTwoFactorCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  CURRENT_TERMS_VERSION,
  generateRecoveryCodes,
  postToDraft,
  selectBootWorkspace,
  workspaceAddressOfRoute,
} from "../AppHelpers.ts";
import type { PaidPlan } from "../PlanIntent.ts";
import {
  paidPlanOfRoute,
  planSearchOf,
  rememberPlanIntent,
  takePlanIntent,
} from "../PlanIntent.ts";
import { consentQueryOf } from "./oauthGrants.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import {
  allocateWorkspaceHydration,
  AppMessage,
  assignRelativeRedirectIfSafe,
  confirmWhileSignedInNotice,
  currentBrowserRelativePath,
  defaultNotifications,
  isLiveMutating,
  makeHydrateWorkspaceCmd,
  makeSessionHydrateCommand,
  mergeHydratedWorkspace,
  needsSignIn,
  needsWorkspaceHydration,
  prepareTikTokCreatorInfoForDraft,
  resetSessionStatePatch,
  resetTikTokCreatorInfoPatch,
  syncDraftsForWorkspace,
} from "./shared.ts";

interface OAuthProviderToggleState {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly connectedCount: number;
  readonly label: "Google" | "GitHub";
}

const resolveProviderAccountState = (
  account: WorkspaceSnapshot["account"],
  {
    githubAuthEnabled,
    googleAuthEnabled,
    provider,
  }: {
    readonly githubAuthEnabled: boolean;
    readonly googleAuthEnabled: boolean;
    readonly provider: "google" | "github";
  },
): OAuthProviderToggleState => ({
  configured: provider === "google" ? googleAuthEnabled : githubAuthEnabled,
  connected: provider === "google" ? account.googleConnected : account.githubConnected,
  connectedCount: (account.googleConnected ? 1 : 0) + (account.githubConnected ? 1 : 0),
  label: provider === "google" ? "Google" : "GitHub",
});

const handleLiveOAuthProviderToggle = (
  $: AppUpdate<"ToggledAccountOAuthProvider">,
  provider: "google" | "github",
  state: OAuthProviderToggleState,
  seq: number,
) => {
  if (state.connected) {
    return $.evolve({
      nextSeq: seq + 1,
      toasts: appendToast(
        $.model.toasts,
        seq,
        `${state.label} is already connected to this account`,
        "info",
      ),
    });
  }

  if (!state.configured) {
    return $.evolve({
      nextSeq: seq + 1,
      toasts: appendToast(
        $.model.toasts,
        seq,
        `${state.label} isn't set up on this server`,
        "info",
      ),
    });
  }

  return $.evolve({}).run(
    StartSocialAuthCommand.make({
      callbackPath: "/account/settings/security",
      linkToAccount: true,
      provider,
    }).pipe(
      Command.map((result) =>
        AppMessage.RemoteActionCompleted({
          error: result.ok ? null : result.error,
          ok: result.ok,
          successMessage: null,
        }),
      ),
    ),
  );
};

const buildDemoOAuthTogglePatch = (
  account: WorkspaceSnapshot["account"],
  provider: "google" | "github",
  state: OAuthProviderToggleState,
): { readonly account: WorkspaceSnapshot["account"]; readonly toastMessage: string } | null => {
  if (state.connected && state.connectedCount <= 1) {
    return null;
  }

  const nextConnected = !state.connected;

  return {
    account:
      provider === "google"
        ? { ...account, googleConnected: nextConnected }
        : { ...account, githubConnected: nextConnected },
    toastMessage: `${state.label} OAuth ${nextConnected ? "connected" : "disconnected"}`,
  };
};

const startLiveSignOut = (
  $: AppUpdate<"SignedOut"> | AppUpdate<"SwitchedWelcomeAccount">,
  welcomeSwitch: boolean,
) => {
  if ($.model.authSubmitting) {
    return $.model;
  }

  return $.evolve({
    authSubmitting: true,
    workspaceMenuOpen: false,
  }).run(
    SignOutSessionCommand.make().pipe(
      Command.map((result) =>
        AppMessage.SignOutCompleted({
          error: result.ok ? null : result.error,
          ok: result.ok,
          status: result.ok ? 200 : result.status,
          ...(welcomeSwitch ? { welcomeSwitch: true } : {}),
        }),
      ),
    ),
  );
};

const clearSessionPersistenceForAccount = (accountId: string | undefined): void => {
  const seen = new Set<string>();
  const modelUserId = accountId?.trim() ?? "";
  if (modelUserId.length > 0) {
    seen.add(modelUserId);
    clearUserPersistence(modelUserId);
  }

  const scopedUserId = readPersistedSessionScope().userId;
  if (scopedUserId.length > 0 && scopedUserId !== "anonymous" && !seen.has(scopedUserId)) {
    clearUserPersistence(scopedUserId);
  }

  clearPersistedSessionScope();
  savePlanIntent(null);
};

const redirectTargetOf = (route: AppRoute): string | undefined =>
  route._tag === "Signup" || route._tag === "Login" ? route.search.redirect : undefined;

/** The first page of someone who has a workspace. Those who came for a plan find it in Billing. */
const signedInPageOf = (workspaceAddress: string, plan: PaidPlan | null) => {
  const page = plan === null ? AppNavigation.WorkspaceIndex : AppNavigation.SettingsBilling;

  return page.replace({ params: { workspace: workspaceAddress } }).pipe(Command.asNoop);
};

const analyticsConsentSwitchPatch = (previousUserId: string | undefined, nextUserId: string) => {
  const prev = previousUserId?.trim() ?? "";
  const next = nextUserId.trim();
  if (prev === next) {
    return {};
  }

  if (prev.length > 0) {
    resetPostHogOnSignOut();
  }

  return {
    analyticsConsent: "unavailable" as const,
    analyticsConsentUserId: null,
  };
};

const authenticatedUserFieldsOf = (user: BrowserSessionState["user"] | undefined) => ({
  email: user?.email ?? null,
  name: user?.name ?? null,
  twoFactorEnabled: user?.twoFactorEnabled === true,
  userId: user?.id ?? null,
});

const noAuthenticatedBundle: AuthenticatedBundleResult = {
  billingEnabled: null,
  oauthProviders: null,
  runtimeConfig: null,
  session: null,
  sessions: [],
  workspaces: [],
};

const emailAuthCompletedOf = ({
  bundle,
  ...outcome
}: {
  readonly bundle: AuthenticatedBundleResult | null;
  readonly error: string | null;
  readonly ok: boolean;
  readonly redirected: boolean;
  readonly requiresEmailVerification: boolean;
  readonly twoFactorRequired: boolean;
}) => {
  const { billingEnabled, oauthProviders, runtimeConfig, session, sessions, workspaces } =
    bundle ?? noAuthenticatedBundle;

  return AppMessage.EmailAuthCompleted({
    ...outcome,
    ...authenticatedUserFieldsOf(session?.user),
    authenticated: session?.authenticated === true,
    billingEnabled,
    githubEnabled: runtimeConfig?.providers.github === true,
    googleEnabled: runtimeConfig?.providers.google === true,
    oauthProviders,
    sessions: [...sessions],
    workspaces: [...workspaces],
  });
};

const completeEmailAuthWithoutWorkspace = (
  $: AppUpdate<"EmailAuthCompleted">,
  input: {
    readonly billingEnabled: boolean | null;
    readonly consentSwitchPatch: ReturnType<typeof analyticsConsentSwitchPatch>;
    readonly githubEnabled: boolean;
    readonly googleEnabled: boolean;
    readonly nextAvatar: string;
    readonly oauthProviders: AppMsg<"EmailAuthCompleted">["oauthProviders"];
    readonly plan: PaidPlan | null;
    readonly redirectTarget: string | undefined;
    readonly resolvedEmail: string;
    readonly resolvedName: string;
    readonly resolvedUserId: string;
    readonly sessions: AppMsg<"EmailAuthCompleted">["sessions"];
    readonly twoFactorEnabled: boolean;
  },
) => {
  savePersistedSessionScope(input.resolvedUserId, "");
  const emptySnap: WorkspaceSnapshot = {
    account: {
      ...makeEmptyWorkspaceSnapshot({
        email: input.resolvedEmail,
        id: input.resolvedUserId,
        name: input.resolvedName,
      }).account,
      mfaEnabled: input.twoFactorEnabled,
      sessions: [...input.sessions],
    },
    activeWorkspaceId: "",
    workspaces: [],
  };

  const evolvedNoWs = $.evolve({
    ...input.consentSwitchPatch,
    acctAvatarDraft: input.nextAvatar,
    acctDefaultWorkspaceDraft: "",
    acctEmailDraft: input.resolvedEmail,
    acctNameDraft: input.resolvedName,
    authError: null,
    authNotice: null,
    authPassword: "",
    authStatus: "authenticated" as const,
    authSubmitting: false,
    authTermsAccepted: false,
    authTwoFactorCode: "",
    authTwoFactorRequired: false,
    githubAuthEnabled: input.githubEnabled,
    googleAuthEnabled: input.googleEnabled,
    isDemoMode: false,
    modalSubmitting: false,
    oauthProviders: input.oauthProviders,
    samlVerifyingDomain: false,
    samlVerifyingDomainWorkspaceId: null,
    savingComposerWorkspaceId: null,
    serverBillingEnabled: input.billingEnabled ?? $.model.serverBillingEnabled,
    sessionEpoch: $.model.sessionEpoch + 1,
    sessionError: null,
    snapshot: emptySnap,
    submittingModalWorkspaceId: null,
    workspaceHydrationSeq: {},
  });

  if (assignRelativeRedirectIfSafe(input.redirectTarget)) {
    return evolvedNoWs;
  }

  return evolvedNoWs.run(
    AppNavigation.OnboardingWelcome.replace({ search: planSearchOf(input.plan) }).pipe(
      Command.asNoop,
    ),
  );
};

const buildEmailAuthSignedInSnapshot = (input: {
  readonly activeWorkspace: WorkspaceSnapshot["workspaces"][number];
  readonly defaultWorkspaceSlug: string;
  readonly email: string;
  readonly name: string;
  readonly nextAvatar: string;
  readonly sessions: WorkspaceSnapshot["account"]["sessions"];
  readonly twoFactorEnabled: boolean;
  readonly userId: string;
  readonly workspaces: readonly WorkspaceSnapshot["workspaces"][number][];
}): WorkspaceSnapshot => ({
  account: {
    avatarInitials: input.nextAvatar,
    defaultWorkspaceSlug: input.defaultWorkspaceSlug,
    email: input.email,
    githubConnected: false,
    githubHandle: "",
    googleConnected: false,
    googleEmail: "",
    id: input.userId,
    mfaEnabled: input.twoFactorEnabled,
    name: input.name,
    notifications: defaultNotifications(),
    sessions: [...input.sessions],
  },
  activeWorkspaceId: input.activeWorkspace.id,
  workspaces: [...input.workspaces],
});

const selectInitialSignedInWorkspace = (
  mergedWorkspaces: readonly WorkspaceSnapshot["workspaces"][number][],
  userId: string,
) => {
  const savedSlug = readDefaultWorkspaceSlug(undefined, "");
  const validSavedDefault =
    savedSlug.length > 0 ? findWorkspaceByAddress(mergedWorkspaces, savedSlug) : undefined;
  const firstWs =
    validSavedDefault ??
    selectBootWorkspace(mergedWorkspaces, {
      sessionWorkspaceId: readPersistedSessionWorkspaceId(userId),
    });
  const firstIndex =
    firstWs !== undefined
      ? mergedWorkspaces.findIndex((workspace) => workspace.id === firstWs.id)
      : -1;
  const shouldHydrateFirst =
    firstWs !== undefined &&
    isLiveBrowserSession() &&
    firstWs.id.length > 0 &&
    needsWorkspaceHydration(firstWs, firstIndex === 0);

  return { firstWs, shouldHydrateFirst, validSavedDefault };
};

export const authHandlers = {
  AcceptedInvitation: ($: AppUpdate<"AcceptedInvitation">) => {
    if ($.model.route._tag !== "Invite") {
      return $.model;
    }

    const inviteSlug = $.model.route.params.slug;
    const targetWorkspaceId = $.model.route.search.workspace ?? inviteSlug;
    const inviteEmail = $.model.route.search.email ?? $.model.snapshot.account.email;
    const userId = $.model.snapshot.account.id ?? "";

    if (!isLiveMutating($.model)) {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({ authSubmitting: false }).run(
        AppNavigation.WorkspaceIndex.push({
          params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
        }).pipe(Command.asNoop),
      );
    }

    return $.evolve({ authError: null, authSubmitting: true }).run(
      AcceptInvitationCommand.make({
        email: inviteEmail,
        invitationId: inviteSlug,
        userId,
        workspaceId: targetWorkspaceId,
      }).pipe(
        Command.map((result) =>
          AppMessage.InvitationAccepted({
            error: result.ok ? null : result.error,
            ok: result.ok,
            workspaceId: targetWorkspaceId,
          }),
        ),
      ),
    );
  },

  AccountDeletedRemote: (
    $: AppUpdate<"AccountDeletedRemote">,
    { error, ok }: AppMsg<"AccountDeletedRemote">,
  ) => {
    const seq = $.model.nextSeq;
    if (!ok) {
      return $.evolve({
        modalSubmitting: false,
        nextSeq: seq + 1,
        submittingModalWorkspaceId: null,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not delete account",
          "danger",
          error ?? "Verify your current password and try again.",
        ),
      });
    }

    clearSessionPersistenceForAccount($.model.snapshot.account.id);
    clearAnalyticsConsentRecord();
    setActiveBackendWorkspaceId("");
    saveOnboardingRole(null);
    resetPostHogOnSignOut();

    return $.evolve({
      ...resetSessionStatePatch($.model),
      accountDeleted: true,
      authStatus: "unauthenticated" as const,
      nextSeq: seq + 1,
      snapshot: makeEmptyWorkspaceSnapshot(),
      toasts: appendToast([], seq, "Account deleted", "warning"),
    }).run(AppNavigation.Login.replace().pipe(Command.asNoop));
  },

  BrowserSessionHydrated: (
    $: AppUpdate<"BrowserSessionHydrated">,
    {
      authenticated,
      billingEnabled,
      email,
      githubEnabled,
      googleEnabled,
      linkedProviders,
      name,
      oauthProviders,
      sessionEpoch,
      sessionError,
      sessions,
      twoFactorEnabled,
      userId,
      workspaces,
    }: AppMsg<"BrowserSessionHydrated">,
  ) => {
    if (sessionEpoch !== $.model.sessionEpoch) {
      return $.model;
    }

    if ($.model.isDemoMode) {
      return $.evolve({
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        serverBillingEnabled: billingEnabled,
      });
    }

    if (sessionError !== undefined && sessionError !== null) {
      if ($.model.authStatus === "authenticated") {
        const seq = $.model.nextSeq;

        return $.evolve({
          githubAuthEnabled: githubEnabled,
          googleAuthEnabled: googleEnabled,
          nextSeq: seq + 1,
          oauthProviders,
          serverBillingEnabled: billingEnabled,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Couldn't check your session",
            "danger",
            sessionError,
          ),
        });
      }

      return $.evolve({
        authStatus: "error" as const,
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        serverBillingEnabled: billingEnabled,
        sessionError,
      });
    }

    if (!authenticated || userId === null) {
      // The session ended elsewhere, so nobody signs out here to clear what it left behind.
      clearAllUserPersistence();
      clearPersistedSessionScope();
      setActiveBackendWorkspaceId("");
      const emptySnapshot = makeEmptyWorkspaceSnapshot();
      const needsLogin = isLiveBrowserSession() && needsSignIn($.model.route);
      const redirectPath = currentBrowserRelativePath($.model.route);
      const oauthQuery =
        $.model.route._tag === "OAuthConsent"
          ? (globalThis.window?.location?.search?.slice(1) ?? $.model.pendingOAuthQuery)
          : $.model.pendingOAuthQuery;

      const unauthState = $.evolve({
        ...resetSessionStatePatch($.model),
        ...($.model.authStatus === "checking" || $.model.authStatus === "error"
          ? {
              authEmail: $.model.authEmail,
              authError: $.model.authError,
              authName: $.model.authName,
              authNotice: $.model.authNotice,
              authPassword: $.model.authPassword,
              authSamlDomain: $.model.authSamlDomain,
            }
          : {}),
        authStatus: "unauthenticated" as const,
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        pendingOAuthQuery: oauthQuery,
        ...($.model.route._tag === "Connect" ? { publicConnect: $.model.publicConnect } : {}),
        ...($.model.route._tag === "Review" ? { publicReview: $.model.publicReview } : {}),
        serverBillingEnabled: billingEnabled,
        sessionError: null,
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

    // The link still needs the password of the new account, so this browser's own account waits.
    if ($.model.route._tag === "Login" && $.model.route.search.confirm === "email") {
      return $.evolve({
        authNotice: confirmWhileSignedInNotice(resolvedEmail),
        authStatus: "unauthenticated" as const,
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        serverBillingEnabled: billingEnabled,
        sessionError: null,
      });
    }

    // Someone signed in never sees the sign-in page, where this message would otherwise show.
    const signInReplyPatch =
      $.model.authStatus !== "authenticated" && $.model.authError !== null
        ? {
            authError: null,
            nextSeq: $.model.nextSeq + 1,
            toasts: appendToast(
              $.model.toasts,
              $.model.nextSeq,
              `You're signed in as ${resolvedEmail}`,
              "info",
              $.model.authError,
            ),
          }
        : {};
    const nextAvatar = initialsOf(resolvedName);
    const mergedWorkspaces = workspaces.map((incoming) =>
      mergeHydratedWorkspace(
        userId,
        $.model.snapshot.workspaces.find((existing) => existing.id === incoming.id),
        incoming,
      ),
    );
    const routeAddress = workspaceAddressOfRoute($.model.route);
    const savedSlug = readDefaultWorkspaceSlug(undefined, "");
    const validSavedDefault =
      savedSlug.length > 0 ? findWorkspaceByAddress(mergedWorkspaces, savedSlug) : undefined;
    const matchedWorkspace = selectBootWorkspace(mergedWorkspaces, {
      defaultAddress: savedSlug,
      routeAddress: $.model.route._tag === "Demo" ? null : routeAddress,
      sessionWorkspaceId: readPersistedSessionWorkspaceId(userId),
    });

    const consentSwitchPatch = analyticsConsentSwitchPatch($.model.snapshot.account.id, userId);

    identifyAppUser(userId);

    const redirectTarget = redirectTargetOf($.model.route);

    if (
      ($.model.route._tag === "Login" || $.model.route._tag === "Signup") &&
      $.model.pendingOAuthQuery.length > 0
    ) {
      return $.evolve({
        ...consentSwitchPatch,
        ...signInReplyPatch,
        acctAvatarDraft: nextAvatar,
        acctEmailDraft: resolvedEmail,
        acctNameDraft: resolvedName,
        authStatus: "authenticated" as const,
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        serverBillingEnabled: billingEnabled,
        sessionError: null,
      }).run(
        ContinueOAuthAuthorizeCommand.make({ oauthQuery: $.model.pendingOAuthQuery }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    const linkedSet = new Set(
      (linkedProviders ?? []).map((provider) => provider.trim().toLowerCase()),
    );
    const googleConnected = linkedSet.has("google");
    const githubConnected = linkedSet.has("github");

    const plan = takePlanIntent($.model.route);

    if (matchedWorkspace === undefined) {
      savePersistedSessionScope(userId, "");
      const noWsSnapshot: WorkspaceSnapshot = {
        account: {
          ...makeEmptyWorkspaceSnapshot({
            email: resolvedEmail,
            id: userId,
            name: resolvedName,
          }).account,
          githubConnected,
          githubHandle: githubConnected ? resolvedName : "",
          googleConnected,
          googleEmail: googleConnected ? resolvedEmail : "",
          mfaEnabled: twoFactorEnabled,
          sessions: [...sessions],
        },
        activeWorkspaceId: "",
        workspaces: [],
      };

      const state = $.evolve({
        ...consentSwitchPatch,
        ...signInReplyPatch,
        acctAvatarDraft: nextAvatar,
        acctDefaultWorkspaceDraft: "",
        acctEmailDraft: resolvedEmail,
        acctNameDraft: resolvedName,
        authStatus: "authenticated" as const,
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        serverBillingEnabled: billingEnabled,
        sessionError: null,
        snapshot: noWsSnapshot,
      });

      if (assignRelativeRedirectIfSafe(redirectTarget)) {
        return state;
      }

      const isWelcomedWithPlan =
        $.model.route._tag === "OnboardingWelcome" && plan === paidPlanOfRoute($.model.route);

      if (
        !isWelcomedWithPlan &&
        $.model.route._tag !== "Invite" &&
        $.model.route._tag !== "OAuthConsent" &&
        $.model.route._tag !== "Review" &&
        $.model.route._tag !== "Connect"
      ) {
        return state.run(
          AppNavigation.OnboardingWelcome.replace({ search: planSearchOf(plan) }).pipe(
            Command.asNoop,
          ),
        );
      }

      return state;
    }

    const resolvedDefaultSlug = workspaceAddressOf(
      { workspaces: mergedWorkspaces },
      validSavedDefault ?? matchedWorkspace,
    );
    setActiveBackendWorkspaceId(matchedWorkspace.id);
    savePersistedSessionScope(userId, matchedWorkspace.id);
    if (validSavedDefault === undefined) {
      saveDefaultWorkspaceSlug(resolvedDefaultSlug);
    }
    groupAppWorkspace(matchedWorkspace.id, matchedWorkspace.planTier);

    const hydratedSnapshot: WorkspaceSnapshot = {
      account: {
        avatarInitials: nextAvatar,
        defaultWorkspaceSlug: resolvedDefaultSlug,
        email: resolvedEmail,
        githubConnected,
        githubHandle: githubConnected ? resolvedName : "",
        googleConnected,
        googleEmail: googleConnected ? resolvedEmail : "",
        id: userId,
        mfaEnabled: twoFactorEnabled,
        name: resolvedName,
        notifications: defaultNotifications(),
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
              ? postToDraft(foundPost, matchedWorkspace.timezone, matchedWorkspace.mediaAssets)
              : makeDefaultComposerDraft(matchedWorkspace.connections, matchedWorkspace.timezone);
          })()
        : makeDefaultComposerDraft(matchedWorkspace.connections, matchedWorkspace.timezone);

    const matchedIndex = mergedWorkspaces.findIndex(
      (workspace) => workspace.id === matchedWorkspace.id,
    );
    const shouldHydrateMatched =
      isLiveMutating($.model) &&
      matchedWorkspace.id.length > 0 &&
      needsWorkspaceHydration(matchedWorkspace, matchedIndex === 0);
    const hydration = shouldHydrateMatched
      ? allocateWorkspaceHydration($.model, matchedWorkspace.id)
      : undefined;

    const isComposerRoute =
      currentRoute._tag === "PublishNew" || currentRoute._tag === "PublishPost";
    const tiktokSessionLoad = isComposerRoute
      ? prepareTikTokCreatorInfoForDraft($.model, matchedWorkspace, hydratedComposerDraft, {
          forceReload: true,
          isLiveOverride: !$.model.isDemoMode && isLiveBrowserSession(),
        })
      : { cmd: null, patch: resetTikTokCreatorInfoPatch };

    const nextState = $.evolve({
      ...consentSwitchPatch,
      ...signInReplyPatch,
      acctAvatarDraft: nextAvatar,
      acctDefaultWorkspaceDraft: resolvedDefaultSlug,
      acctEmailDraft: resolvedEmail,
      acctNameDraft: resolvedName,
      authStatus: "authenticated" as const,
      composerBaselineDraft: hydratedComposerDraft,
      composerDraft: hydratedComposerDraft,
      ...tiktokSessionLoad.patch,
      githubAuthEnabled: githubEnabled,
      googleAuthEnabled: googleEnabled,
      oauthProviders,
      serverBillingEnabled: billingEnabled,
      sessionError: null,
      snapshot: hydratedSnapshot,
      ...(hydration !== undefined
        ? { workspaceHydrationSeq: hydration.workspaceHydrationSeq }
        : {}),
      ...syncDraftsForWorkspace(matchedWorkspace),
    });

    if (assignRelativeRedirectIfSafe(redirectTarget)) {
      return nextState;
    }

    const commands = [];
    if (
      $.model.route._tag === "Index" ||
      $.model.route._tag === "WorkspaceIndex" ||
      $.model.route._tag === "Login" ||
      $.model.route._tag === "Signup" ||
      plan !== null
    ) {
      commands.push(signedInPageOf(workspaceAddressOf(hydratedSnapshot, matchedWorkspace), plan));
    }

    if (hydration !== undefined) {
      commands.push(
        makeHydrateWorkspaceCmd(
          { serverBillingEnabled: billingEnabled, snapshot: hydratedSnapshot },
          matchedWorkspace,
          hydration.hydrationSeq,
          true,
        ),
      );
    }

    if (tiktokSessionLoad.cmd !== null) {
      commands.push(tiktokSessionLoad.cmd);
    }

    return Array.isReadonlyArrayNonEmpty(commands) ? nextState.run(...commands) : nextState;
  },

  CancelledTwoFactor: ($: AppUpdate<"CancelledTwoFactor">) =>
    $.evolve({
      authError: null,
      authTwoFactorCode: "",
      authTwoFactorRequired: false,
      authTwoFactorUseBackup: false,
    }),

  ChangedAccountAvatarDraft: (
    $: AppUpdate<"ChangedAccountAvatarDraft">,
    { initials }: AppMsg<"ChangedAccountAvatarDraft">,
  ) => $.evolve({ acctAvatarDraft: initials }),

  ChangedAccountDefaultWorkspaceDraft: (
    $: AppUpdate<"ChangedAccountDefaultWorkspaceDraft">,
    { slug }: AppMsg<"ChangedAccountDefaultWorkspaceDraft">,
  ) => $.evolve({ acctDefaultWorkspaceDraft: slug }),

  ChangedAccountEmailDraft: (
    $: AppUpdate<"ChangedAccountEmailDraft">,
    { email }: AppMsg<"ChangedAccountEmailDraft">,
  ) => $.evolve({ acctEmailDraft: email }),

  ChangedAccountMfaPasswordDraft: (
    $: AppUpdate<"ChangedAccountMfaPasswordDraft">,
    { value }: AppMsg<"ChangedAccountMfaPasswordDraft">,
  ) => $.evolve({ acctMfaPasswordDraft: value }),

  ChangedAccountNameDraft: (
    $: AppUpdate<"ChangedAccountNameDraft">,
    { name }: AppMsg<"ChangedAccountNameDraft">,
  ) => $.evolve({ acctNameDraft: name }),

  ChangedAuthEmail: ($: AppUpdate<"ChangedAuthEmail">, { value }: AppMsg<"ChangedAuthEmail">) =>
    $.evolve({ authEmail: value, authError: null }),

  ChangedAuthName: ($: AppUpdate<"ChangedAuthName">, { value }: AppMsg<"ChangedAuthName">) =>
    $.evolve({ authName: value, authError: null }),

  ChangedAuthPassword: (
    $: AppUpdate<"ChangedAuthPassword">,
    { value }: AppMsg<"ChangedAuthPassword">,
  ) => $.evolve({ authPassword: value, authError: null }),

  ChangedAuthSamlDomain: (
    $: AppUpdate<"ChangedAuthSamlDomain">,
    { value }: AppMsg<"ChangedAuthSamlDomain">,
  ) => $.evolve({ authSamlDomain: value, authError: null }),

  ChangedAuthTwoFactorCode: (
    $: AppUpdate<"ChangedAuthTwoFactorCode">,
    { value }: AppMsg<"ChangedAuthTwoFactorCode">,
  ) => $.evolve({ authError: null, authTwoFactorCode: value }),

  ChangedDeleteAccountConfirm: (
    $: AppUpdate<"ChangedDeleteAccountConfirm">,
    { value }: AppMsg<"ChangedDeleteAccountConfirm">,
  ) => $.evolve({ deleteAccountConfirm: value }),

  ChangedDeleteAccountPassword: (
    $: AppUpdate<"ChangedDeleteAccountPassword">,
    { value }: AppMsg<"ChangedDeleteAccountPassword">,
  ) => $.evolve({ deleteAccountPassword: value }),

  ChangedTwoFactorSetupCode: (
    $: AppUpdate<"ChangedTwoFactorSetupCode">,
    { value }: AppMsg<"ChangedTwoFactorSetupCode">,
  ) => $.evolve({ twoFactorSetupCode: value, twoFactorSetupError: null }),

  ConfirmedTwoFactorSetup: ($: AppUpdate<"ConfirmedTwoFactorSetup">) => {
    const code = $.model.twoFactorSetupCode.trim();
    if (code.length < 6 || $.model.modalSubmitting) {
      return $.model;
    }

    return $.evolve({
      modalSubmitting: true,
      submittingModalWorkspaceId: null,
      twoFactorSetupError: null,
    }).run(
      ConfirmTwoFactorSetupCommand.make({ code }).pipe(
        Command.map((result) =>
          AppMessage.RemoteMfaVerifiedCompleted({
            error: result.error,
            ok: result.ok,
          }),
        ),
      ),
    );
  },

  DeletedAccount: ($: AppUpdate<"DeletedAccount">) => {
    const seq = $.model.nextSeq;

    if (isLiveMutating($.model)) {
      if ($.model.modalSubmitting) {
        return $.model;
      }

      const password = $.model.deleteAccountPassword.trim();

      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: null }).run(
        DeleteUserAccountCommand.make(password.length > 0 ? { password } : {}).pipe(
          Command.map((result) =>
            AppMessage.AccountDeletedRemote({
              error: result.ok ? null : result.error,
              ok: result.ok,
            }),
          ),
        ),
      );
    }

    clearSessionPersistenceForAccount($.model.snapshot.account.id);
    clearAnalyticsConsentRecord();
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

  EmailAuthCompleted: (
    $: AppUpdate<"EmailAuthCompleted">,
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
    }: AppMsg<"EmailAuthCompleted">,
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
        authTwoFactorTrustDevice: false,
      });
    }

    if (requiresEmailVerification === true || !authenticated) {
      const notice = `Account created. Open the link we mailed to ${$.model.authEmail.trim()}, then sign in.`;

      return $.evolve({
        authError: null,
        authNotice: notice,
        authPassword: "",
        authStatus: "unauthenticated" as const,
        authSubmitting: false,
        authTermsAccepted: false,
        authTwoFactorCode: "",
        authTwoFactorRequired: false,
        githubAuthEnabled: githubEnabled,
        googleAuthEnabled: googleEnabled,
        oauthProviders,
        serverBillingEnabled: billingEnabled ?? $.model.serverBillingEnabled,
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
    const { firstWs, shouldHydrateFirst, validSavedDefault } = selectInitialSignedInWorkspace(
      mergedWorkspaces,
      resolvedUserId,
    );

    const emailConsentSwitchPatch = analyticsConsentSwitchPatch(
      $.model.snapshot.account.id,
      resolvedUserId,
    );

    if (resolvedUserId.length > 0) {
      identifyAppUser(resolvedUserId);
    }

    const plan = takePlanIntent($.model.route);
    const redirectTarget = redirectTargetOf($.model.route);

    if (firstWs === undefined) {
      return completeEmailAuthWithoutWorkspace($, {
        billingEnabled,
        consentSwitchPatch: emailConsentSwitchPatch,
        githubEnabled,
        googleEnabled,
        nextAvatar,
        oauthProviders,
        plan,
        redirectTarget,
        resolvedEmail,
        resolvedName,
        resolvedUserId,
        sessions,
        twoFactorEnabled,
      });
    }

    const resolvedDefaultSlug = workspaceAddressOf(
      { workspaces: mergedWorkspaces },
      validSavedDefault ?? firstWs,
    );
    setActiveBackendWorkspaceId(firstWs.id);
    savePersistedSessionScope(resolvedUserId, firstWs.id);
    if (validSavedDefault === undefined) {
      saveDefaultWorkspaceSlug(resolvedDefaultSlug);
    }
    groupAppWorkspace(firstWs.id, firstWs.planTier);

    const hydratedSnapshot = buildEmailAuthSignedInSnapshot({
      activeWorkspace: firstWs,
      defaultWorkspaceSlug: resolvedDefaultSlug,
      email: resolvedEmail,
      name: resolvedName,
      nextAvatar,
      sessions,
      twoFactorEnabled,
      userId: resolvedUserId,
      workspaces: mergedWorkspaces,
    });

    const resolvedBillingEnabled = billingEnabled ?? $.model.serverBillingEnabled;
    const nextHydrationSeq = shouldHydrateFirst ? { [firstWs.id]: 1 } : {};

    const initialSignedInDraft = makeDefaultComposerDraft(firstWs.connections, firstWs.timezone);
    const evolvedSignedIn = $.evolve({
      ...emailConsentSwitchPatch,
      acctAvatarDraft: nextAvatar,
      acctDefaultWorkspaceDraft: resolvedDefaultSlug,
      acctEmailDraft: resolvedEmail,
      acctNameDraft: resolvedName,
      authError: null,
      authNotice: null,
      authPassword: "",
      authStatus: "authenticated" as const,
      authSubmitting: false,
      authTermsAccepted: false,
      authTwoFactorCode: "",
      authTwoFactorRequired: false,
      composerBaselineDraft: initialSignedInDraft,
      composerDraft: initialSignedInDraft,
      githubAuthEnabled: githubEnabled,
      googleAuthEnabled: googleEnabled,
      isDemoMode: false,
      modalSubmitting: false,
      oauthProviders,
      samlVerifyingDomain: false,
      samlVerifyingDomainWorkspaceId: null,
      savingComposerWorkspaceId: null,
      serverBillingEnabled: resolvedBillingEnabled,
      sessionEpoch: $.model.sessionEpoch + 1,
      sessionError: null,
      snapshot: hydratedSnapshot,
      submittingModalWorkspaceId: null,
      workspaceHydrationSeq: nextHydrationSeq,
      ...syncDraftsForWorkspace(firstWs),
    });

    if (assignRelativeRedirectIfSafe(redirectTarget)) {
      return evolvedSignedIn;
    }

    const navCmd = signedInPageOf(workspaceAddressOf(hydratedSnapshot, firstWs), plan);
    if (shouldHydrateFirst) {
      return evolvedSignedIn.run(
        navCmd,
        makeHydrateWorkspaceCmd(
          { serverBillingEnabled: resolvedBillingEnabled, snapshot: hydratedSnapshot },
          firstWs,
          1,
          true,
        ),
      );
    }

    return evolvedSignedIn.run(navCmd);
  },

  InvitationAccepted: (
    $: AppUpdate<"InvitationAccepted">,
    { error, ok, workspaceId }: AppMsg<"InvitationAccepted">,
  ) => {
    if (!ok) {
      return $.evolve({
        authError: error ?? "Couldn't accept the invitation. Check your link and try again.",
        authSubmitting: false,
      });
    }

    setActiveBackendWorkspaceId(workspaceId);
    const seq = $.model.nextSeq;

    return $.evolve({
      authError: null,
      authSubmitting: false,
      nextSeq: seq + 1,
      toasts: appendToast($.model.toasts, seq, "Invitation accepted", "success"),
    }).run(
      makeSessionHydrateCommand($.model.sessionEpoch),
      AppNavigation.WorkspaceIndex.replace({ params: { workspace: workspaceId } }).pipe(
        Command.asNoop,
      ),
    );
  },

  NavigatedAuthMode: ($: AppUpdate<"NavigatedAuthMode">, { mode }: AppMsg<"NavigatedAuthMode">) => {
    const redirect =
      $.model.route._tag === "Login" || $.model.route._tag === "Signup"
        ? $.model.route.search.redirect
        : undefined;
    const plan = paidPlanOfRoute($.model.route) ?? takePlanIntent($.model.route);
    // The sign-in page has no place for the plan, so this tab keeps it for after the sign-in.
    savePlanIntent(mode === "login" ? plan : null);

    return $.evolve({
      authError: null,
      authNotice: null,
      authTermsAccepted: false,
      authTwoFactorCode: "",
      authTwoFactorRequired: false,
    }).run(
      (mode === "signup"
        ? AppNavigation.Signup.push({
            search: {
              ...planSearchOf(plan),
              ...(redirect !== undefined ? { redirect } : {}),
            },
          })
        : AppNavigation.Login.push({
            search: redirect !== undefined ? { redirect } : {},
          })
      ).pipe(Command.asNoop),
    );
  },

  NavigatedToLogin: ($: AppUpdate<"NavigatedToLogin">) => {
    const redirectPath = currentBrowserRelativePath($.model.route);
    const comesBack =
      $.model.route._tag !== "NotFound" && redirectPath !== "/" && redirectPath !== "/login";

    return $.evolve({ authError: null, authNotice: null }).run(
      AppNavigation.Login.push({
        search: comesBack ? { redirect: redirectPath } : {},
      }).pipe(Command.asNoop),
    );
  },

  OAuthConsentCompleted: (
    $: AppUpdate<"OAuthConsentCompleted">,
    { accepted, error, ok, redirected }: AppMsg<"OAuthConsentCompleted">,
  ) => {
    if (!ok) {
      return $.evolve({
        authError: error ?? "That didn't work. Sign in and start again from the app.",
        authSubmitting: false,
      });
    }

    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const consentNext = $.evolve({
      authError: null,
      authSubmitting: false,
      nextSeq: seq + 1,
      toasts: appendToast(
        $.model.toasts,
        seq,
        accepted ? "Access allowed" : "Access denied",
        accepted ? "success" : "info",
      ),
    });

    if (redirected !== true && workspace.slug.length > 0) {
      return consentNext.run(
        AppNavigation.WorkspaceIndex.push({
          params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
        }).pipe(Command.asNoop),
      );
    }

    return consentNext;
  },

  RegeneratedRecoveryCodes: ($: AppUpdate<"RegeneratedRecoveryCodes">) => {
    const seq = $.model.nextSeq;

    if (isLiveMutating($.model)) {
      const password = $.model.acctMfaPasswordDraft;
      if (password.length === 0) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast($.model.toasts, seq, "Enter your current password first", "warning"),
        });
      }

      return $.evolve({ nextSeq: seq + 1 }).run(
        RegenerateBackupCodesCommand.make({ password }).pipe(
          Command.map((result) =>
            AppMessage.RemoteBackupCodesCompleted({
              backupCodes: [...result.backupCodes],
              error: result.error,
              ok: result.ok,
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
      toasts: appendToast($.model.toasts, seq, "10 new recovery codes generated", "success"),
    });
  },

  RemoteBackupCodesCompleted: (
    $: AppUpdate<"RemoteBackupCodesCompleted">,
    { backupCodes, error, ok }: AppMsg<"RemoteBackupCodesCompleted">,
  ) => {
    const seq = $.model.nextSeq;
    if (!ok) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Couldn't make new recovery codes",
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
      toasts: appendToast($.model.toasts, seq, "New recovery codes ready", "success"),
    });
  },

  RemoteMfaToggleCompleted: (
    $: AppUpdate<"RemoteMfaToggleCompleted">,
    {
      backupCodes,
      enabled,
      error,
      ok,
      pendingVerification,
      totpUri,
    }: AppMsg<"RemoteMfaToggleCompleted">,
  ) => {
    const seq = $.model.nextSeq;
    if (!ok) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not change two-factor authentication",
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
        },
      },
      toasts: appendToast(
        $.model.toasts,
        seq,
        enabled ? "Two-factor authentication is on" : "Two-factor authentication is off",
        "success",
      ),
    });
  },

  RemoteMfaVerifiedCompleted: (
    $: AppUpdate<"RemoteMfaVerifiedCompleted">,
    { error, ok }: AppMsg<"RemoteMfaVerifiedCompleted">,
  ) => {
    const seq = $.model.nextSeq;
    if (!ok) {
      return $.evolve({
        modalSubmitting: false,
        submittingModalWorkspaceId: null,
        twoFactorSetupError:
          error ?? "That code didn't work. Check your phone's clock and try again.",
      });
    }

    const codes = [...$.model.pendingMfaBackupCodes];

    return $.evolve({
      activeModal: Array.match(codes, {
        onEmpty: () => "none" as const,
        onNonEmpty: () => "recoveryCodes" as const,
      }),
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
        },
      },
      submittingModalWorkspaceId: null,
      toasts: appendToast($.model.toasts, seq, "Two-factor authentication is on", "success"),
      twoFactorSetupCode: "",
      twoFactorSetupError: null,
    });
  },

  RetriedSessionCheck: ($: AppUpdate<"RetriedSessionCheck">) =>
    $.evolve({
      authStatus: "checking" as const,
      sessionError: null,
    }).run(makeSessionHydrateCommand($.model.sessionEpoch)),

  AccountIdentitySavedRemote: (
    $: AppUpdate<"AccountIdentitySavedRemote">,
    { error, nameSaved, ok, previousEmail, previousName }: AppMsg<"AccountIdentitySavedRemote">,
  ) => {
    if (ok) {
      return $.model;
    }

    const seq = $.model.nextSeq;

    return $.evolve({
      acctEmailDraft: previousEmail,
      ...(!nameSaved ? { acctNameDraft: previousName } : {}),
      nextSeq: seq + 1,
      snapshot: {
        ...$.model.snapshot,
        account: {
          ...$.model.snapshot.account,
          email: previousEmail,
          ...(!nameSaved ? { name: previousName } : {}),
        },
      },
      toasts: appendToast(
        $.model.toasts,
        seq,
        "Could not update account",
        "danger",
        error ?? "The server rejected this request.",
      ),
    });
  },

  AccountSessionsRevokeCompleted: (
    $: AppUpdate<"AccountSessionsRevokeCompleted">,
    { error, ok, previousSessions }: AppMsg<"AccountSessionsRevokeCompleted">,
  ) => {
    if (ok) {
      return $.model;
    }

    const seq = $.model.nextSeq;

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: {
        ...$.model.snapshot,
        account: {
          ...$.model.snapshot.account,
          sessions: [...previousSessions],
        },
      },
      toasts: appendToast(
        $.model.toasts,
        seq,
        "Couldn't sign out that device",
        "danger",
        error ?? "The server rejected this request.",
      ),
    });
  },

  RevokedAllOtherSessions: ($: AppUpdate<"RevokedAllOtherSessions">) => {
    const seq = $.model.nextSeq;
    const previousSessions = [...$.model.snapshot.account.sessions];

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: {
        ...$.model.snapshot,
        account: {
          ...$.model.snapshot.account,
          sessions: $.model.snapshot.account.sessions.filter((session) => session.current),
        },
      },
      toasts: appendToast($.model.toasts, seq, "Signed out everywhere else", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RevokeOtherAccountSessionsCommand.make({}).pipe(
          Command.map((result) =>
            AppMessage.AccountSessionsRevokeCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              previousSessions,
            }),
          ),
        ),
      );
    }

    return next;
  },

  RevokedSession: ($: AppUpdate<"RevokedSession">, { sessionId }: AppMsg<"RevokedSession">) => {
    const seq = $.model.nextSeq;
    const previousSessions = [...$.model.snapshot.account.sessions];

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
          Command.map((result) =>
            AppMessage.AccountSessionsRevokeCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              previousSessions,
            }),
          ),
        ),
      );
    }

    return next;
  },

  SamlSsoCompleted: (
    $: AppUpdate<"SamlSsoCompleted">,
    { error, ok }: AppMsg<"SamlSsoCompleted">,
  ) =>
    ok
      ? $.evolve({ authSubmitting: false })
      : $.evolve({
          authError: error ?? "No company sign-in is set up for that domain.",
          authSubmitting: false,
        }),

  SavedAccountDefaultWorkspace: ($: AppUpdate<"SavedAccountDefaultWorkspace">) => {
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

  SavedAccountIdentity: ($: AppUpdate<"SavedAccountIdentity">) => {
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
      toastMessage = "Open the link we mailed to your new address";
    } else if (nameChanged && !emailChanged && !avatarChanged) {
      toastMessage = "Account name updated";
    } else if (avatarChanged && !nameChanged && !emailChanged) {
      toastMessage = "Avatar updated";
    }

    const next = $.evolve({
      acctEmailDraft: nextEmail,
      acctNameDraft: nextName,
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
          Command.map((result) =>
            AppMessage.AccountIdentitySavedRemote({
              error: result.ok ? null : result.error,
              nameSaved: result.nameSaved,
              ok: result.ok,
              previousEmail: current.email,
              previousName: current.name,
            }),
          ),
        ),
      );
    }

    return next;
  },

  SignOutCompleted: (
    $: AppUpdate<"SignOutCompleted">,
    { error, ok, status, welcomeSwitch }: AppMsg<"SignOutCompleted">,
  ) => {
    const seq = $.model.nextSeq;

    if (!ok && status !== 401) {
      return $.evolve({
        authSubmitting: false,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not sign out",
          "danger",
          error ?? "You may still be signed in. Try again.",
        ),
      });
    }

    clearSessionPersistenceForAccount($.model.snapshot.account.id);
    setActiveBackendWorkspaceId("");
    saveOnboardingRole(null);
    resetPostHogOnSignOut();

    return $.evolve({
      ...resetSessionStatePatch($.model),
      authStatus: "unauthenticated" as const,
      isDemoMode: false,
      onboardingRole: null,
      snapshot: makeEmptyWorkspaceSnapshot(),
      ...(welcomeSwitch === true ? { welcomeSwitchNotice: true } : {}),
    }).run(AppNavigation.Login.replace().pipe(Command.asNoop));
  },

  SignedOut: ($: AppUpdate<"SignedOut">) => {
    if (isLiveMutating($.model)) {
      return startLiveSignOut($, false);
    }

    clearSessionPersistenceForAccount($.model.snapshot.account.id);
    setActiveBackendWorkspaceId("");
    saveOnboardingRole(null);
    resetPostHogOnSignOut();

    const liveBrowser = isLiveBrowserSession();
    const next = $.evolve({
      ...resetSessionStatePatch($.model),
      authStatus: "unauthenticated" as const,
      isDemoMode: false,
      onboardingRole: null,
      ...(liveBrowser ? { snapshot: makeEmptyWorkspaceSnapshot() } : {}),
    });
    const navCmd = (
      liveBrowser ? AppNavigation.Login.replace() : AppNavigation.OnboardingWelcome.push()
    ).pipe(Command.asNoop);

    return next.run(navCmd);
  },

  SubmittedEmailAuth: ($: AppUpdate<"SubmittedEmailAuth">) => {
    if ($.model.authSubmitting) {
      return $.model;
    }

    const mode = $.model.route._tag === "Signup" ? "signup" : "login";
    if (mode === "signup" && $.model.serverBillingEnabled === true && !$.model.authTermsAccepted) {
      return $.evolve({
        authError:
          "Accept the Terms of Service and acknowledge the Privacy Policy to create an account.",
      });
    }

    rememberPlanIntent($.model.route);

    return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
      SubmitEmailAuthCommand.make({
        email: $.model.authEmail.trim(),
        mode,
        name: $.model.authName.trim(),
        password: $.model.authPassword,
        ...($.model.pendingOAuthQuery.length > 0
          ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
          : {}),
        ...planSearchOf(paidPlanOfRoute($.model.route)),
        ...(mode === "signup" && $.model.serverBillingEnabled === true && $.model.authTermsAccepted
          ? { termsAcceptedVersion: CURRENT_TERMS_VERSION }
          : {}),
      }).pipe(Command.map(emailAuthCompletedOf)),
    );
  },

  SubmittedOAuthConsent: (
    $: AppUpdate<"SubmittedOAuthConsent">,
    { accept }: AppMsg<"SubmittedOAuthConsent">,
  ) => {
    if ($.model.authSubmitting) {
      return $.model;
    }

    const workspaceId = $.model.oauthConsentWorkspaceId;
    if (accept && workspaceId.length === 0) {
      return $.evolve({ authError: "Choose the workspace this app can use." });
    }

    const oauthQuery = consentQueryOf($.model);

    return $.evolve({ authError: null, authSubmitting: true }).run(
      SubmitOAuthConsentCommand.make({ accept, oauthQuery, workspaceId }).pipe(
        Command.map((result) => AppMessage.OAuthConsentCompleted(result)),
      ),
    );
  },

  SubmittedSamlSso: ($: AppUpdate<"SubmittedSamlSso">) => {
    if ($.model.authSubmitting) {
      return $.model;
    }

    rememberPlanIntent($.model.route);

    return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
      SubmitSamlSsoCommand.make({
        domain: $.model.authSamlDomain.trim().toLowerCase(),
        ...($.model.pendingOAuthQuery.length > 0
          ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
          : {}),
      }).pipe(
        Command.map((result) =>
          AppMessage.SamlSsoCompleted({ error: result.error, ok: result.ok }),
        ),
      ),
    );
  },

  SubmittedTwoFactor: ($: AppUpdate<"SubmittedTwoFactor">) => {
    if ($.model.authSubmitting) {
      return $.model;
    }

    return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
      VerifyTwoFactorCommand.make({
        code: $.model.authTwoFactorCode.replaceAll(/\s+/gu, ""),
        ...($.model.pendingOAuthQuery.length > 0
          ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
          : {}),
        trustDevice: $.model.authTwoFactorTrustDevice,
        useBackupCode: $.model.authTwoFactorUseBackup,
      }).pipe(
        Command.map((result) =>
          emailAuthCompletedOf({
            ...result,
            requiresEmailVerification: false,
            twoFactorRequired: false,
          }),
        ),
      ),
    );
  },

  SwitchedWelcomeAccount: ($: AppUpdate<"SwitchedWelcomeAccount">) => {
    if (isLiveMutating($.model)) {
      return startLiveSignOut($, true);
    }

    clearSessionPersistenceForAccount($.model.snapshot.account.id);
    setActiveBackendWorkspaceId("");
    saveOnboardingRole(null);
    resetPostHogOnSignOut();

    return $.evolve({
      ...resetSessionStatePatch($.model),
      onboardingRole: null,
      welcomeSwitchNotice: true,
    });
  },

  ToggledAccountMfa: (
    $: AppUpdate<"ToggledAccountMfa">,
    { enabled }: AppMsg<"ToggledAccountMfa">,
  ) => {
    const seq = $.model.nextSeq;

    if (isLiveMutating($.model)) {
      const password = $.model.acctMfaPasswordDraft;
      if (password.length === 0) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast($.model.toasts, seq, "Enter your current password first", "warning"),
        });
      }

      return $.evolve({ nextSeq: seq + 1 }).run(
        ToggleAccountTwoFactorCommand.make({ enable: enabled, password }).pipe(
          Command.map((result) =>
            AppMessage.RemoteMfaToggleCompleted({
              backupCodes: [...result.backupCodes],
              enabled: result.enabled,
              error: result.error,
              ok: result.ok,
              pendingVerification: result.pendingVerification,
              totpUri: result.totpUri,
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
        enabled ? "Two-factor authentication is on" : "Two-factor authentication is off",
        "info",
      ),
    });
  },

  ToggledAccountNotification: (
    $: AppUpdate<"ToggledAccountNotification">,
    { enabled, key }: AppMsg<"ToggledAccountNotification">,
  ) => {
    if (isLiveMutating($.model)) {
      return $.model;
    }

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

  ToggledAccountOAuthProvider: (
    $: AppUpdate<"ToggledAccountOAuthProvider">,
    { provider }: AppMsg<"ToggledAccountOAuthProvider">,
  ) => {
    const account = $.model.snapshot.account;
    const state = resolveProviderAccountState(account, {
      githubAuthEnabled: $.model.githubAuthEnabled,
      googleAuthEnabled: $.model.googleAuthEnabled,
      provider,
    });
    const seq = $.model.nextSeq;

    if (isLiveMutating($.model)) {
      return handleLiveOAuthProviderToggle($, provider, state, seq);
    }

    const patch = buildDemoOAuthTogglePatch(account, provider, state);
    if (patch === null) {
      return $.model;
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: { ...$.model.snapshot, account: patch.account },
      toasts: appendToast($.model.toasts, seq, patch.toastMessage, "info"),
    });
  },

  ToggledAuthTermsAccepted: ($: AppUpdate<"ToggledAuthTermsAccepted">) => {
    const nextAccepted = !$.model.authTermsAccepted;

    return $.evolve({
      ...(nextAccepted ? { authError: null } : {}),
      authTermsAccepted: nextAccepted,
    });
  },

  ToggledTwoFactorBackupMode: ($: AppUpdate<"ToggledTwoFactorBackupMode">) =>
    $.evolve({
      authError: null,
      authTwoFactorCode: "",
      authTwoFactorUseBackup: !$.model.authTwoFactorUseBackup,
    }),

  ToggledTwoFactorTrustDevice: ($: AppUpdate<"ToggledTwoFactorTrustDevice">) =>
    $.evolve({ authTwoFactorTrustDevice: !$.model.authTwoFactorTrustDevice }),
};
