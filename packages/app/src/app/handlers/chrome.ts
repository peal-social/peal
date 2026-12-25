import type { PealThemeMode } from "@peal/ui/app";
import { Command } from "effect/ui";
import { isLiveBrowserSession, setActiveBackendWorkspaceId } from "../../api/PealBackendClient.ts";
import { makeDefaultComposerDraft } from "../../features/composer/ComposerView.ts";
import { saveThemePreference, syncDocumentThemeClass } from "../../persistence/AppPersistence.ts";
import { AppRoute } from "../../routes.ts";
import { workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
} from "../../state/WorkspaceData.ts";
import { captureAppEvent, captureAppPageview } from "../../telemetry/PostHogClient.ts";
import { LoadPublicConnectCommand } from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  copyTextSafely,
  hasOpenOverlay,
  isDemoRoute,
  isSettingsRoute,
  modalClosePatch,
  overlayClosePatch,
  postToDraft,
  pushSettingsPage,
  pushWorkspaceSection,
  syncSnapshotWorkspace,
  updateActiveWorkspace,
} from "../AppHelpers.ts";
import { dismissComposerOrWarn } from "./publish.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import {
  activateWorkspaceSideEffects,
  allocateWorkspaceHydration,
  AppMessage,
  currentBrowserRelativePath,
  isLiveMutating,
  isPublicUnauthRoute,
  makeHydrateWorkspaceCmd,
  makeSessionHydrateCommand,
  loadPublicReviewCmd,
  mapPublicConnectPayload,
  prepareTikTokCreatorInfoForDraft,
  resetSessionStatePatch,
  resetTikTokCreatorInfoPatch,
  syncDraftsForWorkspace,
} from "./shared.ts";

const addStaleWorkspaceId = (
  staleWorkspaceIds: readonly string[],
  workspaceId: string,
): readonly string[] =>
  workspaceId.length === 0 || staleWorkspaceIds.includes(workspaceId)
    ? staleWorkspaceIds
    : [...staleWorkspaceIds, workspaceId];

const maybeHydrateAfterRemoteAction = (
  $: AppUpdate<"RemoteActionCompleted">,
  patch: Partial<AppUpdate<"RemoteActionCompleted">["model"]>,
  workspace: ReturnType<typeof activeWorkspaceOf>,
  isRollback: boolean,
) => {
  const canHydrate =
    isLiveMutating($.model) && workspace.id.length > 0 && $.model.authStatus === "authenticated";
  if (!canHydrate) {
    return $.evolve(patch);
  }

  const hydration = allocateWorkspaceHydration($.model, workspace.id);
  const nextStaleWorkspaceIds = isRollback
    ? addStaleWorkspaceId($.model.staleWorkspaceIds, workspace.id)
    : $.model.staleWorkspaceIds;

  return $.evolve({
    ...patch,
    ...(isRollback ? { staleWorkspaceIds: nextStaleWorkspaceIds } : {}),
    workspaceHydrationSeq: hydration.workspaceHydrationSeq,
  }).run(makeHydrateWorkspaceCmd($.model, workspace, hydration.hydrationSeq, false, isRollback));
};

const accountSessionsRoutePatch = (
  model: {
    readonly authStatus: string;
    readonly isDemoMode: boolean;
    readonly route: { readonly _tag: string };
  },
  nextRouteTag: string,
  liveBrowser: boolean,
  enteringDemo: boolean,
  nextIsDemo: boolean,
) => {
  if (enteringDemo && !model.isDemoMode) {
    return {
      accountSessionsStatus: "idle" as const,
      currentSessionId: null,
      currentSessionToken: null,
    };
  }
  if (
    liveBrowser &&
    !nextIsDemo &&
    model.authStatus === "authenticated" &&
    nextRouteTag === "AccountSettingsSecurity" &&
    model.route._tag !== "AccountSettingsSecurity"
  ) {
    return { accountSessionsStatus: "loading" as const };
  }

  return {};
};

export const chromeHandlers = {
  BackedFilterCategory: ($: AppUpdate<"BackedFilterCategory">) =>
    $.evolve({ activeFilterCategory: null, filterPopoverQuery: "" }),

  ChangedCommandQuery: (
    $: AppUpdate<"ChangedCommandQuery">,
    { query }: AppMsg<"ChangedCommandQuery">,
  ) => $.evolve({ commandQuery: query }),

  ChangedConnectivity: (
    $: AppUpdate<"ChangedConnectivity">,
    { online }: AppMsg<"ChangedConnectivity">,
  ) => {
    const recoveredOnline = online && !$.model.browserOnline;
    if (!recoveredOnline || !isLiveMutating($.model) || $.model.authStatus !== "authenticated") {
      return $.model.browserOnline === online ? $.model : $.evolve({ browserOnline: online });
    }

    const workspace = activeWorkspaceOf($.model.snapshot);
    if (workspace.id.length === 0 || !$.model.staleWorkspaceIds.includes(workspace.id)) {
      return $.evolve({ browserOnline: online });
    }

    const hydration = allocateWorkspaceHydration($.model, workspace.id);

    return $.evolve({
      browserOnline: online,
      workspaceHydrationSeq: hydration.workspaceHydrationSeq,
    }).run(makeHydrateWorkspaceCmd($.model, workspace, hydration.hydrationSeq, false, true));
  },

  ChangedFilterPopoverQuery: (
    $: AppUpdate<"ChangedFilterPopoverQuery">,
    { query }: AppMsg<"ChangedFilterPopoverQuery">,
  ) => $.evolve({ filterPopoverQuery: query }),

  ChangedRoute: ($: AppUpdate<"ChangedRoute">, { route }: AppMsg<"ChangedRoute">) => {
    captureAppPageview(AppRoute.printPath(route));
    const liveBrowser = isLiveBrowserSession();
    const enteringDemo = isDemoRoute(route);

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
            AppNavigation.Publish.replace({
              params: { workspace: workspaceAddressOf($.model.snapshot, firstWs) },
            }).pipe(Command.asNoop),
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
    const leavingDemo = !enteringDemo && $.model.isDemoMode;

    if (enteringDemo && !$.model.isDemoMode) {
      baseSnapshot = makeDemoWorkspaceSnapshot();
      nextIsDemo = true;
      setActiveBackendWorkspaceId("");
    } else if (leavingDemo) {
      baseSnapshot = liveBrowser ? makeEmptyWorkspaceSnapshot() : makeInitialWorkspaceSnapshot();
      nextIsDemo = false;
      shouldReloadSession = liveBrowser;
      setActiveBackendWorkspaceId("");
    }

    const sessionReset = leavingDemo ? resetSessionStatePatch($.model) : undefined;
    const nextSessionEpoch = sessionReset?.sessionEpoch ?? $.model.sessionEpoch;

    // Guard unauthenticated live navigation to protected production routes
    if (
      liveBrowser &&
      !nextIsDemo &&
      $.model.authStatus === "unauthenticated" &&
      !isPublicUnauthRoute(route)
    ) {
      const redirectPath = currentBrowserRelativePath(route);

      return $.evolve({
        ...(sessionReset !== undefined
          ? {
              ...sessionReset,
              pendingOAuthQuery: $.model.pendingOAuthQuery,
            }
          : {}),
        ...modalClosePatch,
        isDemoMode: false,
        modalSubmitting: false,
        route,
        samlVerifyingDomain: false,
        samlVerifyingDomainWorkspaceId: null,
        submittingModalWorkspaceId: null,
      }).run(
        AppNavigation.Login.replace({
          search: redirectPath !== "/" ? { redirect: redirectPath } : {},
        }).pipe(Command.asNoop),
      );
    }

    const nextSnapshot = syncSnapshotWorkspace(baseSnapshot, route);
    const workspace = activeWorkspaceOf(nextSnapshot);
    const { account } = nextSnapshot;
    const activeWorkspaceChanged =
      !nextIsDemo && workspace.id.length > 0 && workspace.id !== $.model.snapshot.activeWorkspaceId;
    if (activeWorkspaceChanged) {
      activateWorkspaceSideEffects(account.id, workspace, nextIsDemo);
    }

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
      commands.push(makeSessionHydrateCommand(nextSessionEpoch));
    }

    const needsInitialHydration =
      !nextIsDemo &&
      workspace.id.length > 0 &&
      workspace.summaryOnly === true &&
      ($.model.workspaceHydrationSeq[workspace.id] ?? 0) === 0;
    const needsStaleReload =
      !nextIsDemo && workspace.id.length > 0 && $.model.staleWorkspaceIds.includes(workspace.id);
    const hydration =
      (activeWorkspaceChanged || needsInitialHydration || needsStaleReload) &&
      liveBrowser &&
      $.model.authStatus === "authenticated"
        ? allocateWorkspaceHydration($.model, workspace.id)
        : undefined;
    if (hydration !== undefined) {
      commands.push(
        makeHydrateWorkspaceCmd(
          $.model,
          workspace,
          hydration.hydrationSeq,
          activeWorkspaceChanged || needsInitialHydration,
          needsStaleReload,
        ),
      );
    }

    if (liveBrowser && !nextIsDemo && route._tag === "Review") {
      const token = route.params.token;
      commands.push(loadPublicReviewCmd(token));
    }

    if (liveBrowser && !nextIsDemo && route._tag === "Connect") {
      const token = route.params.token;
      commands.push(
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

    const composerRoutePatch = (() => {
      if (matchedPost !== undefined) {
        if (!activeWorkspaceChanged && $.model.composerDraft.editingPostId === matchedPost.id) {
          return {};
        }

        const nextDraft = postToDraft(matchedPost, workspace.timezone, workspace.mediaAssets);

        return {
          composerBaselineDraft: nextDraft,
          composerDraft: nextDraft,
          composerPreviewPlatform: matchedPost.platforms[0] ?? null,
          composerSavedNotice: null,
        };
      }

      if (
        activeWorkspaceChanged ||
        ($.model.route._tag === "PublishPost" && route._tag !== "PublishPost")
      ) {
        const freshDraft = makeDefaultComposerDraft(workspace.connections, workspace.timezone);

        return {
          composerBaselineDraft: freshDraft,
          composerDraft: freshDraft,
          composerPreviewPlatform: null,
          composerSavedNotice: null,
        };
      }

      return {};
    })();

    const resetComposerDraft =
      sessionReset !== undefined
        ? makeDefaultComposerDraft(workspace.connections, workspace.timezone)
        : undefined;

    const effectiveComposerDraft =
      composerRoutePatch.composerDraft ?? resetComposerDraft ?? $.model.composerDraft;
    const isComposerRoute = route._tag === "PublishNew" || route._tag === "PublishPost";
    const tiktokRouteLoad = (() => {
      if (isComposerRoute) {
        return prepareTikTokCreatorInfoForDraft($.model, workspace, effectiveComposerDraft, {
          forceReload: activeWorkspaceChanged,
          isLiveOverride: !nextIsDemo && liveBrowser && $.model.authStatus === "authenticated",
        });
      }
      if (activeWorkspaceChanged || sessionReset !== undefined) {
        return { cmd: null, patch: resetTikTokCreatorInfoPatch };
      }

      return { cmd: null, patch: {} };
    })();
    if (tiktokRouteLoad.cmd !== null) {
      commands.push(tiktokRouteLoad.cmd);
    }

    const nextState = $.evolve({
      ...(sessionReset !== undefined && resetComposerDraft !== undefined
        ? {
            ...sessionReset,
            composerBaselineDraft: resetComposerDraft,
            composerDraft: resetComposerDraft,
            pendingOAuthQuery: $.model.pendingOAuthQuery,
          }
        : {}),
      ...accountSessionsRoutePatch($.model, route._tag, liveBrowser, enteringDemo, nextIsDemo),
      acctAvatarDraft: account.avatarInitials,
      acctDefaultWorkspaceDraft: account.defaultWorkspaceSlug,
      acctEmailDraft: account.email,
      acctNameDraft: account.name,
      activeFilterCategory: null,
      ...modalClosePatch,
      ...(shouldReloadSession ? { authStatus: "checking" as const } : {}),
      commandPaletteOpen: false,
      commandQuery: "",
      ...composerRoutePatch,
      ...tiktokRouteLoad.patch,
      copiedFieldId: null,
      filterPopoverQuery: "",
      hoveredChartIndex: null,
      identityMediaMenuOpen: false,
      isDemoMode: nextIsDemo,
      mobileMenuOpen: false,
      modalSubmitting: false,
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
      samlVerifyingDomain: false,
      samlVerifyingDomainWorkspaceId: null,
      snapshot: nextSnapshot,
      submittingModalWorkspaceId: null,
      userMenuOpen: false,
      ...(hydration !== undefined
        ? { workspaceHydrationSeq: hydration.workspaceHydrationSeq }
        : {}),
      workspaceMenuOpen: false,
      ...syncDraftsForWorkspace(workspace),
    });

    return commands.length > 0 ? nextState.run(...commands) : nextState;
  },

  ChangedSystemTheme: (
    $: AppUpdate<"ChangedSystemTheme">,
    { dark }: AppMsg<"ChangedSystemTheme">,
  ) => {
    syncDocumentThemeClass($.model.theme, dark);

    return $.evolve({ systemDark: dark });
  },

  ChangedTheme: ($: AppUpdate<"ChangedTheme">, { theme }: AppMsg<"ChangedTheme">) => {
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

  ClosedModal: ($: AppUpdate<"ClosedModal">) => {
    if ($.model.modalSubmitting) {
      return $.model;
    }

    return $.evolve(modalClosePatch);
  },

  ClosedOverlays: ($: AppUpdate<"ClosedOverlays">) => {
    if ($.model.activeModal !== "none") {
      return $.model.modalSubmitting ? $.model : $.evolve(modalClosePatch);
    }

    if (hasOpenOverlay($.model)) {
      return $.evolve(overlayClosePatch);
    }

    const inComposer = $.model.route._tag === "PublishNew" || $.model.route._tag === "PublishPost";

    if (inComposer) {
      return dismissComposerOrWarn($);
    }

    if (isSettingsRoute($.model.route)) {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.model.mobileMenuOpen
        ? $.evolve({ mobileMenuOpen: false })
        : $.evolve({ mobileMenuOpen: false }).run(
            AppNavigation.Publish.push({
              params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
              search: { view: $.model.publishViewMode },
            }).pipe(Command.asNoop),
          );
    }

    return $.model;
  },

  CopiedValue: ($: AppUpdate<"CopiedValue">, { fieldId, label, value }: AppMsg<"CopiedValue">) => {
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

  DismissedSampleBanner: ($: AppUpdate<"DismissedSampleBanner">) =>
    $.evolve({
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        sampleDataActive: false,
      })),
    }),

  DismissedToast: ($: AppUpdate<"DismissedToast">, { id }: AppMsg<"DismissedToast">) =>
    $.evolve({
      toasts: $.model.toasts.filter((toast) => toast.id !== id),
    }),

  EnteredDemoMode: ($: AppUpdate<"EnteredDemoMode">) => {
    const demoSnapshot = makeDemoWorkspaceSnapshot();
    const demoWs = activeWorkspaceOf(demoSnapshot);
    const demoDraft = makeDefaultComposerDraft(demoWs.connections, demoWs.timezone);
    setActiveBackendWorkspaceId("");

    return $.evolve({
      accountSessionsStatus: "idle" as const,
      authError: null,
      authStatus: "authenticated" as const,
      composerBaselineDraft: demoDraft,
      composerDraft: demoDraft,
      currentSessionId: null,
      currentSessionToken: null,
      isDemoMode: true,
      snapshot: demoSnapshot,
      staleWorkspaceIds: [],
      ...syncDraftsForWorkspace(demoWs),
    }).run(AppNavigation.Demo.push().pipe(Command.asNoop));
  },

  NavigatedBackToWorkspace: ($: AppUpdate<"NavigatedBackToWorkspace">) => {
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
        params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
        search: { view: $.model.publishViewMode },
      }).pipe(Command.asNoop),
    );
  },

  NavigatedToSection: (
    $: AppUpdate<"NavigatedToSection">,
    { section }: AppMsg<"NavigatedToSection">,
  ) => {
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
    }).run(pushWorkspaceSection(section, workspaceAddressOf($.model.snapshot, workspace)));
  },

  NavigatedToSettings: (
    $: AppUpdate<"NavigatedToSettings">,
    { page }: AppMsg<"NavigatedToSettings">,
  ) => {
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
    }).run(pushSettingsPage(page, workspaceAddressOf($.model.snapshot, workspace)));
  },

  OpenedFilterCategory: (
    $: AppUpdate<"OpenedFilterCategory">,
    { categoryId }: AppMsg<"OpenedFilterCategory">,
  ) =>
    $.evolve({
      activeFilterCategory: categoryId,
      filterPopoverQuery: "",
      openFilterBarMenu: "filter" as const,
      openRowMenuId: null,
    }),

  OpenedFilterShortcut: ($: AppUpdate<"OpenedFilterShortcut">) =>
    $.evolve({
      activeFilterCategory: null,
      filterPopoverQuery: "",
      openFilterBarMenu: $.model.openFilterBarMenu === "filter" ? null : ("filter" as const),
      openRowMenuId: null,
    }),

  OpenedModal: ($: AppUpdate<"OpenedModal">, { modal }: AppMsg<"OpenedModal">) =>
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
      submittingModalWorkspaceId: null,
      userMenuOpen: false,
      withdrawConsumerEmail: modal === "withdrawContract" ? $.model.snapshot.account.email : "",
      withdrawConsumerName: modal === "withdrawContract" ? $.model.snapshot.account.name : "",
      withdrawError: null,
      workspaceMenuOpen: false,
    }),

  PressedEscape: ($: AppUpdate<"PressedEscape">) => {
    if ($.model.openFilterBarMenu === "filter" && $.model.activeFilterCategory !== null) {
      return $.evolve({
        activeFilterCategory: null,
        filterPopoverQuery: "",
      });
    }

    if ($.model.activeModal !== "none") {
      return $.model.modalSubmitting ? $.model : $.evolve(modalClosePatch);
    }

    if (hasOpenOverlay($.model)) {
      return $.evolve(overlayClosePatch);
    }

    const inComposer = $.model.route._tag === "PublishNew" || $.model.route._tag === "PublishPost";

    if (inComposer) {
      return dismissComposerOrWarn($);
    }

    if (isSettingsRoute($.model.route)) {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.model.mobileMenuOpen
        ? $.evolve({ mobileMenuOpen: false })
        : $.evolve({ mobileMenuOpen: false }).run(
            AppNavigation.Publish.push({
              params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
              search: { view: $.model.publishViewMode },
            }).pipe(Command.asNoop),
          );
    }

    return $.model;
  },

  RemoteActionCompleted: (
    $: AppUpdate<"RemoteActionCompleted">,
    { error, ok, successMessage }: AppMsg<"RemoteActionCompleted">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (!ok) {
      return maybeHydrateAfterRemoteAction(
        $,
        {
          authError:
            $.model.route._tag === "Invite" ? (error ?? "Request failed") : $.model.authError,
          authSubmitting: false,
          modalSubmitting: false,
          nextSeq: seq + 1,
          submittingModalWorkspaceId: null,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Action failed",
            "danger",
            error ?? "The server rejected this request.",
          ),
        },
        workspace,
        true,
      );
    }

    const basePatch = {
      authSubmitting: false,
      modalSubmitting: false,
      submittingModalWorkspaceId: null,
      ...(successMessage !== null
        ? {
            nextSeq: seq + 1,
            toasts: appendToast($.model.toasts, seq, successMessage, "success"),
          }
        : {}),
    };

    if (isLiveMutating($.model) && $.model.route._tag === "Invite") {
      return $.evolve(basePatch).run(makeSessionHydrateCommand($.model.sessionEpoch));
    }

    return maybeHydrateAfterRemoteAction($, basePatch, workspace, false);
  },

  SelectedIdentityMediaFile: (
    $: AppUpdate<"SelectedIdentityMediaFile">,
    { filename, scope }: AppMsg<"SelectedIdentityMediaFile">,
  ) => {
    const cleanName = filename.trim();

    if (cleanName.length === 0 || isLiveMutating($.model)) {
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

  ToggledCommandPalette: ($: AppUpdate<"ToggledCommandPalette">) =>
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

  ToggledFilterBarMenu: (
    $: AppUpdate<"ToggledFilterBarMenu">,
    { menu }: AppMsg<"ToggledFilterBarMenu">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      filterPopoverQuery: "",
      identityMediaMenuOpen: false,
      openFilterBarMenu: $.model.openFilterBarMenu === menu ? null : menu,
      openRowMenuId: null,
    }),

  ToggledIdentityMediaMenu: ($: AppUpdate<"ToggledIdentityMediaMenu">) =>
    $.evolve({
      identityMediaMenuOpen: !$.model.identityMediaMenuOpen,
      openFilterBarMenu: null,
      openRowMenuId: null,
      userMenuOpen: false,
      workspaceMenuOpen: false,
    }),

  ToggledMobileMenu: ($: AppUpdate<"ToggledMobileMenu">) =>
    $.evolve({ mobileMenuOpen: !$.model.mobileMenuOpen }),

  ToggledRowMenu: ($: AppUpdate<"ToggledRowMenu">, { rowId }: AppMsg<"ToggledRowMenu">) =>
    $.evolve({
      openFilterBarMenu: null,
      openRowMenuId: $.model.openRowMenuId === rowId ? null : rowId,
    }),

  ToggledTheme: ($: AppUpdate<"ToggledTheme">) => {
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

  ToggledUserMenu: ($: AppUpdate<"ToggledUserMenu">) =>
    $.evolve({
      identityMediaMenuOpen: false,
      openFilterBarMenu: null,
      openRowMenuId: null,
      userMenuOpen: !$.model.userMenuOpen,
      workspaceMenuOpen: false,
    }),

  ToggledWelcomeHelp: ($: AppUpdate<"ToggledWelcomeHelp">) =>
    $.evolve({ welcomeHelpOpen: !$.model.welcomeHelpOpen }),

  ToggledWorkspaceMenu: ($: AppUpdate<"ToggledWorkspaceMenu">) =>
    $.evolve({
      identityMediaMenuOpen: false,
      openFilterBarMenu: null,
      openRowMenuId: null,
      userMenuOpen: false,
      workspaceMenuOpen: !$.model.workspaceMenuOpen,
    }),
};
