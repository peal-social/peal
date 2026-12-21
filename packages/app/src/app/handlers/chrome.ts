import type { PealThemeMode } from "@peal/ui/app";
import { Command } from "effect/ui";
import { isLiveBrowserSession, setActiveBackendWorkspaceId } from "../../api/PealBackendClient.ts";
import { makeDefaultComposerDraft } from "../../features/composer/ComposerView.ts";
import { saveThemePreference, syncDocumentThemeClass } from "../../persistence/AppPersistence.ts";
import { AppRoute } from "../../routes.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
} from "../../state/WorkspaceData.ts";
import { captureAppEvent, captureAppPageview } from "../../telemetry/PostHogClient.ts";
import { LoadPublicConnectCommand, LoadPublicReviewCommand } from "../AppCommands.ts";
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
  mapPublicConnectPayload,
  mapPublicReviewPayload,
  resetSessionStatePatch,
  syncDraftsForWorkspace,
} from "./shared.ts";

const maybeHydrateAfterRemoteAction = (
  $: AppUpdate<"RemoteActionCompleted">,
  patch: Partial<AppUpdate<"RemoteActionCompleted">["model"]>,
  workspace: ReturnType<typeof activeWorkspaceOf>,
) => {
  const canHydrate =
    isLiveMutating($.model) && workspace.id.length > 0 && $.model.authStatus === "authenticated";
  if (!canHydrate) {
    return $.evolve(patch);
  }

  const hydration = allocateWorkspaceHydration($.model, workspace.id);

  return $.evolve({
    ...patch,
    workspaceHydrationSeq: hydration.workspaceHydrationSeq,
  }).run(makeHydrateWorkspaceCmd($.model, workspace, hydration.hydrationSeq, false));
};

export const chromeHandlers = {
  BackedFilterCategory: ($: AppUpdate<"BackedFilterCategory">) =>
    $.evolve({ activeFilterCategory: null, filterPopoverQuery: "" }),

  ChangedCommandQuery: (
    $: AppUpdate<"ChangedCommandQuery">,
    { query }: AppMsg<"ChangedCommandQuery">,
  ) => $.evolve({ commandQuery: query }),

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
    const hydration =
      (activeWorkspaceChanged || needsInitialHydration) &&
      liveBrowser &&
      $.model.authStatus === "authenticated"
        ? allocateWorkspaceHydration($.model, workspace.id)
        : undefined;
    if (hydration !== undefined) {
      commands.push(makeHydrateWorkspaceCmd($.model, workspace, hydration.hydrationSeq, true));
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
        return {
          composerDraft: postToDraft(matchedPost, workspace.timezone),
          composerPreviewPlatform: matchedPost.platforms[0] ?? null,
          composerSavedNotice: null,
        };
      }

      if (
        activeWorkspaceChanged ||
        ($.model.route._tag === "PublishPost" && route._tag !== "PublishPost")
      ) {
        return {
          composerDraft: makeDefaultComposerDraft(workspace.connections, workspace.timezone),
          composerPreviewPlatform: null,
          composerSavedNotice: null,
        };
      }

      return {};
    })();

    const nextState = $.evolve({
      ...(sessionReset !== undefined
        ? {
            ...sessionReset,
            composerDraft: makeDefaultComposerDraft(workspace.connections, workspace.timezone),
            pendingOAuthQuery: $.model.pendingOAuthQuery,
          }
        : {}),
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
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({
        composerDraft: makeDefaultComposerDraft(workspace.connections, workspace.timezone),
        composerPreviewPlatform: null,
        composerSavedNotice: null,
      }).run(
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
    setActiveBackendWorkspaceId("");

    return $.evolve({
      authError: null,
      authStatus: "authenticated" as const,
      composerDraft: makeDefaultComposerDraft(demoWs.connections, demoWs.timezone),
      isDemoMode: true,
      snapshot: demoSnapshot,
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
        params: { workspace: workspace.slug },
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
    }).run(pushWorkspaceSection(section, workspace.slug));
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
    }).run(pushSettingsPage(page, workspace.slug));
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
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({
        composerDraft: makeDefaultComposerDraft(workspace.connections, workspace.timezone),
        composerPreviewPlatform: null,
        composerSavedNotice: null,
      }).run(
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

    return maybeHydrateAfterRemoteAction($, basePatch, workspace);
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
