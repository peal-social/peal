import { Effect, Option, Queue, Redacted, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Component, Head, Router, Subscription, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html, HtmlCommand, HtmlHead } from "effect/ui/html";
import { Upload } from "lucide";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { KeymapProvider } from "peal-ui/effect/keyboard/keymap-provider";
import { uiShortcutSheet } from "peal-ui/effect/keyboard/shortcut-sheet";
import { uiAlertDialog, uiCommand, withTooltips } from "peal-ui/effect/overlays";
import { TooltipTrigger } from "peal-ui/effect/overlays/tooltip-trigger";
import {
  buttonClasses,
  uiAlert,
  uiButton,
  uiLinkButton,
  uiSettingsTitle,
} from "peal-ui/effect/primitives";
import { withToasts } from "peal-ui/effect/toast";
import { uiComposerDialog } from "peal-ui/effect/workspace/composer-dialog";
import { sidebarWideQuery } from "peal-ui/lib/design-tokens";
import { listenToSupportUnread, openSupportChat } from "peal-ui/lib/support/events";
import { getThemePreference, setThemePreference, subscribeTheme } from "peal-ui/lib/theme";
import type { ThemePreference } from "peal-ui/lib/theme";
import {
  adoptChat,
  closeChat,
  closedPanel,
  minimize,
  PanelStateSchema,
  pressTab,
  toggleAgent,
} from "#agent/panel-state.ts";
import { AccessUI, NotificationsUI, workspaceDomainLayer } from "#api/domain-ui.ts";
import { browserStaff, staffPost } from "#api/staff.ts";
import {
  CurrentSessionQuery,
  effectiveLocale,
  fetchSignedInUserId,
  loadAnew,
  MeasurementSettingsSchema,
  openInNewTab,
  SaveMeasurementChoiceCommand,
  SessionUserSchema,
  ShowToastCommand,
  SignOutCommand,
} from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { SetActiveWorkspaceCommand } from "#auth/commands.ts";
import { landingOf, nextPathOf } from "#auth/next-path.ts";
import { browserTabSide, mountOtherTabsSync, reconcileTabSession } from "#auth/other-tabs.ts";
import { cameFromProvider, signUpLanding } from "#auth/provider-return.ts";
import { tellOtherTabs } from "#auth/session-news.ts";
import { takeSignIn } from "#auth/sign-in-arrival.ts";
import { invitationOf } from "#auth/sign-up-mode.ts";
import { tabStorage } from "#auth/signed-out-notice.ts";
import { isLeaving, resetTabPerson, showPerson, tabPerson } from "#auth/tab-person.ts";
import { LoadAgentPanelCommand, SaveAgentPanelCommand } from "#browser/storage-commands.ts";
import { connectPlatformOf, platformNameOf } from "#channels/connect-view.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import { asksConsent } from "#measurement/asks.ts";
import {
  browserPrivacySignals,
  parkBrowserMeasurement,
  syncBrowserMeasurement,
} from "#measurement/runtime.ts";
import { consentNow, tabNewsOf, tabsKey } from "#measurement/tabs.ts";
import { AdsPage } from "#pages/ads.ts";
import { AgentChatList, AgentPage } from "#pages/agent.ts";
import { AnalyticsPage } from "#pages/analytics.ts";
import {
  ConfirmEmailPage,
  ForgotPasswordPage,
  InvitationPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from "#pages/auth.ts";
import {
  BillingPage,
  NotificationsPage,
  StudioEditorPage,
} from "#pages/billing-notifications-studio.ts";
import { ArticleEditorPage, BlogChannelPage, BlogChannelTitle, BlogsPage } from "#pages/blogs.ts";
import { ChannelsPage, NewChannelPage } from "#pages/channels.ts";
import { AdsConnectCallbackPage, PlatformConnectCallbackPage } from "#pages/connect-callback.ts";
import { PlatformsPage, WorkspaceHomePage } from "#pages/home.ts";
import { InboxList, InboxPage } from "#pages/inbox.ts";
import { MediaPage } from "#pages/media.ts";
import { PostComposerPage, PostDetailPage, PostImportPage, PostsPage } from "#pages/posts.ts";
import { PostActions, PostDetailMenu, PostDetailTitle } from "#pages/posts/post-actions.ts";
import {
  ConnectLinkPage,
  CreateWorkspaceComponent,
  DevicePage,
  OAuthConsentPage,
  OAuthWorkspacePage,
  renderContractPage,
  renderDataDeletionPage,
  renderSetupChannelsPage,
  ReviewPage,
} from "#pages/public.ts";
import {
  AccountPreferencesPage,
  AccountSecurityPage,
  AuditLogSettingsPage,
  GeneralSettingsPage,
  MembersSettingsPage,
  NotificationSettingsPage,
  renderAccountProfilePage,
  ShortLinksSettingsPage,
  TagsSettingsPage,
  WebhooksSettingsPage,
} from "#pages/settings.ts";
import {
  CommentRulesSettingsPage,
  FeedsSettingsPage,
  FollowUpsSettingsPage,
  QueuesSettingsPage,
  RecyclingSettingsPage,
} from "#pages/settings/automations.ts";
import {
  AgentSettingsPage,
  AssistantSettingsPage,
  MessagesSettingsPage,
} from "#pages/settings/messaging-ai.ts";
import { ChannelSetsSettingsPage, SignaturesSettingsPage } from "#pages/settings/publishing.ts";
import {
  ApiKeysSettingsPage,
  PartnerSettingsPage,
  SecuritySettingsPage,
} from "#pages/settings/security.ts";
import { setupFrame, workspaceFrame } from "#pages/shell.ts";
import type { ContextListSurface } from "#pages/shell.ts";
import { notFoundPage, signedOutFrame, signedOutSignIn } from "#pages/signed-out.ts";
import { renderStaffConsole } from "#pages/staff.ts";
import { shortPostCode } from "#posts/post-code.ts";
import { showsPostsImportHeaderAction } from "#posts/post-display.ts";
import { AppRoute, localizedRouteOf, localizePath, unwrapLocaleRoute } from "#routes.ts";
import type { AppRouteValue, Locale } from "#routes.ts";
import { AgentNewChat, InboxListPrefs } from "#shell/context-lists.ts";
import {
  personalPageOf,
  SettingsDialog,
  SettingsDialogPropsSchema,
  SettingsDialogStateSchema,
  settingsDialogAfter,
  settingsDialogOf,
  settingsDialogOnly,
  settingsDialogSeeded,
  settingsDialogPropsOf,
} from "#shell/settings-dialog.ts";
import type { SettingsDialogProps } from "#shell/settings-dialog.ts";
import {
  helpLinkOf,
  workspaceCommandItems,
  workspaceKeymapBindings,
  workspaceShortcutGroups,
} from "#shell/workspace-commands.ts";
import type { WorkspaceCommandSubpageId } from "#shell/workspace-commands.ts";
import { afterOf, queryOf } from "#staff/paging.ts";
import { onTwoStepRefusal } from "#two-step/refusals.ts";
import { homeOfEffect } from "#workspaces/home.ts";
import { permissionsFor } from "#workspaces/permissions.ts";

// ---------------------------------------------------------------------------
// Workspace-Scoped Area (isolated CommandHeaders + Query.Cache per workspace)
// ---------------------------------------------------------------------------

const ThemePrefSchema = Schema.Literals(["system", "light", "dark"]);
const CommandSubpageSchema = Schema.Literals(["help", "post-filters", "theme", "workspaces"]);

const WorkspaceMsg = UiSchema.TaggedEnum({
  AdoptedAgentChat: { chatId: Schema.String },
  CancelledDiscardComposer: {},
  ChangedCommandQuery: { query: Schema.String },
  ChangedComposerDirty: { dirty: Schema.Boolean },
  ChangedComposerSubmitting: { submitting: Schema.Boolean },
  ChangedShortcutsQuery: { query: Schema.String },
  ChangedTheme: { preference: ThemePrefSchema },
  ChosenMeasurement: { choice: Schema.Literals(["granted", "refused"]) },
  ClickedStopImpersonating: {},
  ClosedAccountMenu: {},
  ClosedAgentPanel: {},
  ClosedAgentTab: { chatId: Schema.String },
  ClosedCommandMenu: {},
  ClosedMobileMenu: {},
  ClosedMore: {},
  ClosedSettingsDialog: {},
  ClosingSettingsDialogAnswered: { outcome: Schema.Literals(["navigated", "blocked"]) },
  ClosedShortcuts: {},
  ClosedSwitcher: {},
  CommittedComposer: { postId: Schema.String, toastTitle: Schema.String },
  ConfirmedDiscardComposer: {},
  DismissedTwoStepBanner: {},
  FollowedSettingsLink: { href: Schema.String },
  HeardSupportUnread: { count: Schema.Finite },
  LoadedAgentPanel: { state: PanelStateSchema },
  MeasurementChoiceSaved: {
    choice: Schema.Literals(["granted", "refused"]),
    decidedAt: Schema.String,
    ok: Schema.Boolean,
  },
  NavigatedToPath: { path: Schema.String },
  OpenedAccountMenu: {},
  OpenedCommandMenu: {},
  OpenedComposer: {},
  OpenedHelp: {},
  OpenedMobileMenu: {},
  OpenedMore: {},
  OpenedShortcuts: {},
  OpenedSwitcher: {},
  PoppedCommandSubpage: {},
  PressedAgentTab: { chatId: Schema.String },
  RanAccountAction: { action: Schema.String },
  RanCommandItem: { value: Schema.String },
  RequestedCloseComposer: {},
  RequestedComposerFromMobileMenu: {},
  RequestedExpandComposer: {},
  SettledCommandMenu: { open: Schema.Boolean },
  SettledComposer: { open: Schema.Boolean },
  SettledMobileMenu: { open: Schema.Boolean },
  StopImpersonatingFailed: {},
  SyncedRoute: { routeKey: Schema.String },
  SyncedTheme: { preference: ThemePrefSchema },
  ToggledAgentPanel: {},
  ToggledMobileMenu: {},
  ChangedRailTooltip: { tooltip: Schema.NullOr(Schema.Literals(["account", "switcher"])) },
  LostSidebarFocus: {},
  SettledSettingsDialog: { open: Schema.Boolean },
  ToggledSidebar: {},
  TriggeredKeymapBinding: { id: Schema.String },
  TwoStepRequired: {},
  WidenedPastSidebar: {},
});

const ApplyWorkspaceThemeCmd = Command.make(
  "WorkspaceSetTheme",
  { args: { preference: ThemePrefSchema } },
  ({ preference }) =>
    Effect.sync(() => {
      setThemePreference(preference);

      return Component.noop;
    }),
);

// Help links (Docs, What's new, Status page) open in a new tab, so the app
// stays open (INTERACTIONS.md, Command Palette).
const OpenExternalUrlCmd = Command.make(
  "WorkspaceOpenExternalUrl",
  { args: { url: Schema.String } },
  ({ url }) =>
    Effect.sync(() => {
      openInNewTab(url);

      return Component.noop;
    }),
);

const StopImpersonatingCmd = Command.make(
  "WorkspaceStopImpersonating",
  { args: { locale: Schema.Literals(["en", "fr"]) } },
  ({ locale }) =>
    staffPost(browserStaff(), {
      body: {},
      path: "impersonation/stop",
      success: Schema.Struct({ staffId: Schema.String }),
    }).pipe(
      Effect.match({
        onFailure: () => WorkspaceMsg.StopImpersonatingFailed(),
        onSuccess: () => {
          loadAnew(localizePath("/admin/users", locale));

          return Component.noop;
        },
      }),
    ),
);

const twoStepRefusalStream = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      onTwoStepRefusal(() => {
        Queue.offerUnsafe(queue, undefined);
      }),
    ),
    (stop) => Effect.sync(stop),
  ),
);

// The page heading, which takes focus when the drawer closes because the
// window grew wider than 880px: the menu button that opened it is hidden
// then, so the kit can't give focus back to it.
const WorkspaceHeading = Html.ref("WorkspaceHeading", "h1");

const wideNow = () =>
  typeof globalThis.matchMedia === "function" && globalThis.matchMedia(sidebarWideQuery).matches;

// ⌘\ and [ (INTERACTIONS.md, Global & Shell): wider than 880px they collapse
// or expand the sidebar; at 880px and narrower, where the sidebar is a
// drawer, they open or close the drawer. The width is read when the key is
// pressed, never to draw.
// Hiding the contextual sidebar hides what had focus when it was inside it
// (its ⋯ menu's Collapse sidebar, or [ pressed on one of its rows): focus
// then goes to the page heading, as when the drawer closes by itself. Read
// once the sidebar is hidden, never to draw.
const SidebarFocusCmd = Command.make("WorkspaceSidebarFocus", {}, () =>
  Effect.sync(() => {
    if (typeof globalThis.document === "undefined") {
      return Component.noop;
    }

    const active = globalThis.document.activeElement;
    const lost =
      active === null ||
      active === globalThis.document.body ||
      active.closest('[data-slot="context-sidebar"]') !== null;

    return lost ? WorkspaceMsg.LostSidebarFocus() : Component.noop;
  }),
);

const SidebarKeyCmd = Command.make("WorkspaceSidebarKey", {}, () =>
  Effect.sync(() => (wideNow() ? WorkspaceMsg.ToggledSidebar() : WorkspaceMsg.ToggledMobileMenu())),
);

// While the drawer is open: the window growing wider than 880px, where the
// sidebar shows beside the panel and the drawer has no place. It starts only
// once the drawer is open, so it never reads the width to draw.
const widenedPastSidebarStream = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof globalThis.matchMedia !== "function") {
        return () => {};
      }

      const query = globalThis.matchMedia(sidebarWideQuery);
      const listener = (event: MediaQueryListEvent) => {
        if (event.matches) {
          Queue.offerUnsafe(queue, undefined);
        }
      };

      query.addEventListener("change", listener);

      // The window may have grown between the drawer opening and this
      // listener starting, which the change event then came before.
      if (query.matches) {
        Queue.offerUnsafe(queue, undefined);
      }

      return () => {
        query.removeEventListener("change", listener);
      };
    }),
    (stop) => Effect.sync(stop),
  ),
);

const OpenSupportChatCmd = Command.make("WorkspaceOpenSupportChat", {}, () =>
  Effect.sync(() => {
    if (typeof globalThis.document !== "undefined") {
      openSupportChat();
    }

    return Component.noop;
  }),
);

const supportUnreadStream = Stream.callback<number>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof globalThis.document === "undefined") {
        return () => {};
      }

      return listenToSupportUnread((count) => {
        Queue.offerUnsafe(queue, count);
      });
    }),
    (stop) => Effect.sync(stop),
  ),
);

const measurementTabNewsStream = Stream.callback<{
  readonly choice: "granted" | "refused";
  readonly decidedAt: string;
}>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof globalThis.window === "undefined") {
        return () => {};
      }

      const listener = (event: StorageEvent) => {
        if (event.key !== tabsKey) {
          return;
        }

        Option.map(tabNewsOf(event.newValue), (news) => {
          if (news.kind === "chosen") {
            Queue.offerUnsafe(queue, { choice: news.consent, decidedAt: news.decidedAt });
          }
        });
      };

      globalThis.window.addEventListener("storage", listener);

      return () => {
        globalThis.window.removeEventListener("storage", listener);
      };
    }),
    (stop) => Effect.sync(stop),
  ),
);

const workspaceThemeStream = Stream.callback<ThemePreference>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      Queue.offerUnsafe(queue, getThemePreference());

      return subscribeTheme(() => {
        Queue.offerUnsafe(queue, getThemePreference());
      });
    }),
    (stop) => Effect.sync(stop),
  ),
);

const pushRouteForPath = (path: string, locale: "en" | "fr") => {
  const resolved = AppRoute.resolve(path);

  if (Option.isNone(resolved)) {
    return null;
  }

  return Router.push(AppRoute, localizedRouteOf(resolved.value.route, locale)).pipe(Command.asNoop);
};

// A personal page's row in the settings dialog changes its page in place:
// the dialog stays one history entry, so Back closes it from any page.
const replaceRouteForPath = (path: string, locale: "en" | "fr") => {
  const resolved = AppRoute.resolve(path);

  if (Option.isNone(resolved)) {
    return null;
  }

  return Router.replace(AppRoute, localizedRouteOf(resolved.value.route, locale)).pipe(
    Command.asNoop,
  );
};

const closedComposerState = {
  composerDirty: false,
  composerDiscardAction: "close" as const,
  composerDiscardOpen: false,
  composerExpandPending: false,
  composerOpen: false,
  composerPending: false,
  composerSubmitting: false,
  mobileComposerPending: false,
} as const;

const isComposerRouteOf = (
  route: AppRouteValue,
  settingsDialog: SettingsDialogProps | undefined,
): boolean =>
  route._tag === "WorkspacePostsNew" ||
  (personalPageOf(route) !== null && settingsDialog?.background?._tag === "WorkspacePostsNew");

const closeSettingsDialogCmd = (
  dialog: SettingsDialogProps | undefined,
  workspaceId: string,
  locale: Locale,
) => {
  const answered = (outcome: "blocked" | "navigated") =>
    WorkspaceMsg.ClosingSettingsDialogAnswered({ outcome });

  if (dialog?.closesBack === true) {
    return Router.Back.make({}).pipe(Command.map(answered));
  }

  const under = dialog?.background ?? AppRoute.WorkspaceHome({ params: { workspaceId } });

  return Router.replace(AppRoute, localizedRouteOf(under, locale)).pipe(Command.map(answered));
};

export const WorkspaceArea = Html.component({
  message: WorkspaceMsg,
  model: Schema.Struct({
    accountMenuOpen: Schema.Boolean,
    agentPanel: PanelStateSchema,
    /**
     * The settings dialog asked to close and hasn't faded out yet: a second
     * request (a double Escape) is dropped, so closing never goes back twice.
     */
    closingSettingsDialog: Schema.Boolean,
    commandOpen: Schema.Boolean,
    commandQuery: Schema.String,
    commandSubpage: Schema.NullOr(CommandSubpageSchema),
    composerDirty: Schema.Boolean,
    composerDiscardAction: Schema.Literals(["close", "expand"]),
    composerDiscardOpen: Schema.Boolean,
    /** Expand closed the composer modal: `/posts/new` pushes once `uiComposerDialog` settles closed. */
    composerExpandPending: Schema.Boolean,
    composerOpen: Schema.Boolean,
    /** The palette's New post ran: the composer modal opens once the palette settles closed. */
    composerPending: Schema.Boolean,
    composerSession: Schema.Int,
    composerSubmitting: Schema.Boolean,
    measurementChosen: Schema.Struct({
      consent: Schema.Literals(["granted", "refused"]),
      decidedAt: Schema.String,
      overConsent: Schema.Literals(["granted", "refused", "undecided"]),
      overDecidedAt: Schema.NullOr(Schema.String),
    }).pipe(Schema.NullOr),
    measurementError: Schema.Boolean,
    measurementSaving: Schema.Boolean,
    /** The mobile drawer's New post ran: the composer modal opens once the drawer settles closed. */
    mobileComposerPending: Schema.Boolean,
    mobileMenuOpen: Schema.Boolean,
    /** The bottom tab bar's More sheet, below 640px. */
    moreOpen: Schema.Boolean,
    /** Which of the rail's menus shows its tooltip. */
    railTooltip: Schema.NullOr(Schema.Literals(["account", "switcher"])),
    routeKey: Schema.String,
    shortcutsOpen: Schema.Boolean,
    /** The palette's Keyboard shortcuts ran: the sheet opens once the palette has settled closed. */
    shortcutsPending: Schema.Boolean,
    shortcutsQuery: Schema.String,
    sidebarCollapsed: Schema.Boolean,
    stoppingImpersonation: Schema.Boolean,
    supportUnread: Schema.Finite,
    switcherOpen: Schema.Boolean,
    theme: ThemePrefSchema,
    twoStepRequired: Schema.Boolean,
  }),
  name: "WorkspaceArea",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    measurement: MeasurementSettingsSchema.pipe(Schema.NullOr, Schema.optionalKey),
    origin: Schema.String,
    route: AppRoute,
    /**
     * The settings dialog (DESIGN.md, Dialogs: Settings dialog): the page
     * under it and how it closes, which the app root follows.
     */
    settingsDialog: SettingsDialogPropsSchema.pipe(Schema.optionalKey),
    supportWebsiteId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    user: SessionUserSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    members: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AccessUI.Members,
    },
    unread: {
      args: ({ props }) => ({ input: { userId: UserId.make(props.user.id) } }),
      query: NotificationsUI.Unread,
    },
    workspaces: {
      args: () => ({ input: {} }),
      query: AccessUI.Workspaces,
    },
  },
  restore: (model) => ({
    ...model,
    ...closedComposerState,
    accountMenuOpen: false,
    closingSettingsDialog: false,
    commandOpen: false,
    commandQuery: "",
    commandSubpage: null,
    mobileMenuOpen: false,
    moreOpen: false,
    railTooltip: null,
    shortcutsOpen: false,
    shortcutsPending: false,
    shortcutsQuery: "",
    stoppingImpersonation: false,
    switcherOpen: false,
  }),
}).make({
  init: ($) =>
    $.set({
      ...closedComposerState,
      accountMenuOpen: false,
      agentPanel: closedPanel,
      closingSettingsDialog: false,
      commandOpen: false,
      commandQuery: "",
      commandSubpage: null,
      composerSession: 0,
      measurementChosen: null,
      measurementError: false,
      measurementSaving: false,
      mobileMenuOpen: false,
      moreOpen: false,
      railTooltip: null,
      routeKey: AppRoute.print($.props.route),
      shortcutsOpen: false,
      shortcutsPending: false,
      shortcutsQuery: "",
      sidebarCollapsed: false,
      stoppingImpersonation: false,
      supportUnread: 0,
      switcherOpen: false,
      theme: "system" as const,
      twoStepRequired: false,
    }).run(
      LoadAgentPanelCommand.make({
        userId: $.props.user.id,
        workspaceId: $.props.workspaceId,
      }).pipe(Command.map((state) => WorkspaceMsg.LoadedAgentPanel({ state }))),
      ...($.props.user.activeWorkspaceId !== $.props.workspaceId &&
      $.props.user.impersonatedBy === null
        ? [
            SetActiveWorkspaceCommand.make({ workspaceId: $.props.workspaceId }).pipe(
              Command.asNoop,
            ),
          ]
        : []),
    ),
  subscriptions: ({ model, props, queries }) => {
    const serverMeasurement = props.measurement ?? null;
    const effectiveMeasurement =
      serverMeasurement === null
        ? null
        : {
            ...serverMeasurement,
            ...consentNow(
              { consent: serverMeasurement.consent, decidedAt: serverMeasurement.decidedAt },
              model.measurementChosen === null
                ? null
                : {
                    consent: model.measurementChosen.consent,
                    decidedAt: model.measurementChosen.decidedAt,
                    over: {
                      consent: model.measurementChosen.overConsent,
                      decidedAt: model.measurementChosen.overDecidedAt,
                    },
                  },
            ),
          };
    const pathname = AppRoute.print(props.route);
    const workspacesList = Option.match(AsyncResult.value(queries.workspaces), {
      onNone: () => [],
      onSome: (w) => w.workspaces.map((ws) => ({ id: ws.workspaceId, slug: ws.slug })),
    });

    return [
      Subscription.make("workspace-route", pathname, () =>
        Stream.make(WorkspaceMsg.SyncedRoute({ routeKey: pathname })),
      ),
      ...(model.mobileMenuOpen
        ? [
            Subscription.make("widened-past-sidebar", "drawer-open", () =>
              widenedPastSidebarStream.pipe(Stream.as(WorkspaceMsg.WidenedPastSidebar())),
            ),
          ]
        : []),
      Subscription.make("two-step-refusal", props.workspaceId, () =>
        twoStepRefusalStream.pipe(Stream.as(WorkspaceMsg.TwoStepRequired())),
      ),
      Subscription.make("workspace-theme", "global", () =>
        workspaceThemeStream.pipe(
          Stream.map((preference) => WorkspaceMsg.SyncedTheme({ preference })),
        ),
      ),
      Subscription.make("support-unread", "global", () =>
        supportUnreadStream.pipe(Stream.map((count) => WorkspaceMsg.HeardSupportUnread({ count }))),
      ),
      Subscription.make("measurement-tab-news", "global", () =>
        measurementTabNewsStream.pipe(
          Stream.map(({ choice, decidedAt }) =>
            WorkspaceMsg.MeasurementChoiceSaved({ choice, decidedAt, ok: true }),
          ),
        ),
      ),
      Subscription.make(
        "measurement-sync",
        `${props.user.id}:${props.workspaceId}:${pathname}:${effectiveMeasurement?.consent ?? "none"}`,
        () =>
          Stream.callback<typeof WorkspaceMsg.Type>(() =>
            Effect.acquireRelease(
              Effect.sync(() => {
                syncBrowserMeasurement({
                  pathname,
                  settings: effectiveMeasurement,
                  userId: props.user.id,
                  workspaces: workspacesList,
                });
              }),
              () => Effect.sync(parkBrowserMeasurement),
            ),
          ),
      ),
    ];
  },
  update: {
    AdoptedAgentChat: ($, { chatId }) => {
      const next = adoptChat($.model.agentPanel, chatId);

      return $.evolve({ agentPanel: next }).run(
        SaveAgentPanelCommand.make({
          state: next,
          userId: $.props.user.id,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.asNoop),
      );
    },
    CancelledDiscardComposer: ($) => $.evolve({ composerDiscardOpen: false }),
    ChangedCommandQuery: ($, { query }) => $.evolve({ commandQuery: query }),
    ChangedComposerDirty: ($, { dirty }) => $.evolve({ composerDirty: dirty }),
    ChangedComposerSubmitting: ($, { submitting }) => $.evolve({ composerSubmitting: submitting }),
    ChangedShortcutsQuery: ($, { query }) => $.evolve({ shortcutsQuery: query }),
    ChangedTheme: ($, { preference }) =>
      $.evolve({ theme: preference }).run(ApplyWorkspaceThemeCmd.make({ preference })),
    ChosenMeasurement: ($, { choice }) =>
      $.model.measurementSaving
        ? $.model
        : $.evolve({ measurementError: false, measurementSaving: true }).run(
            SaveMeasurementChoiceCommand.make({ choice }).pipe(
              Command.map((res) =>
                WorkspaceMsg.MeasurementChoiceSaved({
                  choice: res.choice,
                  decidedAt: res.decidedAt,
                  ok: res.ok,
                }),
              ),
            ),
          ),
    ClickedStopImpersonating: ($) =>
      $.model.stoppingImpersonation
        ? $.model
        : $.evolve({ stoppingImpersonation: true }).run(
            StopImpersonatingCmd.make({ locale: $.props.locale }),
          ),
    ClosedAccountMenu: ($) => $.evolve({ accountMenuOpen: false }),
    ClosedAgentPanel: ($) => {
      const next =
        $.model.agentPanel.shown === null
          ? $.model.agentPanel
          : closeChat($.model.agentPanel, $.model.agentPanel.shown);

      return $.evolve({ agentPanel: next }).run(
        SaveAgentPanelCommand.make({
          state: next,
          userId: $.props.user.id,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.asNoop),
      );
    },
    ClosedAgentTab: ($, { chatId }) => {
      const next = closeChat($.model.agentPanel, chatId);

      return $.evolve({ agentPanel: next }).run(
        SaveAgentPanelCommand.make({
          state: next,
          userId: $.props.user.id,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.asNoop),
      );
    },
    ClosedCommandMenu: ($) =>
      $.evolve({ commandOpen: false, commandQuery: "", commandSubpage: null }),
    ClosedMore: ($) => $.evolve({ moreOpen: false }),
    // Back to the page under the dialog when it opened from it one entry
    // back, so Forward opens it again; otherwise (an address opened
    // directly) that page, or the workspace's Home, takes the dialog's entry.
    ClosedSettingsDialog: ($) => {
      if ($.model.closingSettingsDialog) {
        return $.model;
      }

      return $.evolve({ closingSettingsDialog: true }).run(
        closeSettingsDialogCmd($.props.settingsDialog, $.props.workspaceId, $.props.locale),
      );
    },
    // A close a block stopped leaves the dialog open: it may be asked again.
    ClosingSettingsDialogAnswered: ($, { outcome }) =>
      outcome === "blocked" ? $.evolve({ closingSettingsDialog: false }) : $.model,
    ClosedMobileMenu: ($) =>
      $.evolve({
        accountMenuOpen: false,
        mobileMenuOpen: false,
        moreOpen: false,
        switcherOpen: false,
      }),
    ClosedShortcuts: ($) => $.evolve({ shortcutsOpen: false, shortcutsQuery: "" }),
    ClosedSwitcher: ($) => $.evolve({ switcherOpen: false }),
    CommittedComposer: ($, { postId, toastTitle }) =>
      !$.model.composerOpen
        ? $.model
        : $.evolve(closedComposerState).run(
            ShowToastCommand.make({
              id: `post-committed-${postId}`,
              title: toastTitle,
              type: "success",
            }).pipe(Command.asNoop),
          ),
    ConfirmedDiscardComposer: ($) => {
      if (!$.model.composerOpen || $.model.composerSubmitting) {
        return $.model;
      }

      if ($.model.composerDiscardAction === "expand") {
        return $.evolve({
          ...closedComposerState,
          composerExpandPending: true,
        });
      }

      return $.evolve(closedComposerState);
    },
    DismissedTwoStepBanner: ($) => $.evolve({ twoStepRequired: false }),
    FollowedSettingsLink: ($, { href }) => {
      const cmd = replaceRouteForPath(href, $.props.locale);

      return cmd === null ? $.model : $.run(cmd);
    },
    HeardSupportUnread: ($, { count }) => $.evolve({ supportUnread: count }),
    LoadedAgentPanel: ($, { state }) => $.evolve({ agentPanel: state }),
    MeasurementChoiceSaved: ($, { choice, decidedAt, ok }) => {
      if (!ok) {
        return $.evolve({ measurementError: true, measurementSaving: false });
      }

      const server = $.props.measurement ?? null;

      return $.evolve({
        measurementChosen: {
          consent: choice,
          decidedAt,
          overConsent: server?.consent ?? "undecided",
          overDecidedAt: server?.decidedAt ?? null,
        },
        measurementError: false,
        measurementSaving: false,
      });
    },
    NavigatedToPath: ($, { path }) => {
      const cmd = pushRouteForPath(path, $.props.locale);

      return cmd === null
        ? $.evolve({
            ...closedComposerState,
            accountMenuOpen: false,
            mobileMenuOpen: false,
            moreOpen: false,
            switcherOpen: false,
          })
        : $.evolve({
            ...closedComposerState,
            accountMenuOpen: false,
            mobileMenuOpen: false,
            moreOpen: false,
            switcherOpen: false,
          })
            .run(cmd)
            .viewTransition(["nav"]);
    },
    OpenedAccountMenu: ($) => $.evolve({ accountMenuOpen: true, switcherOpen: false }),
    OpenedCommandMenu: ($) =>
      $.evolve({
        accountMenuOpen: false,
        commandOpen: true,
        commandQuery: "",
        commandSubpage: null,
        composerPending: false,
        mobileComposerPending: false,
        mobileMenuOpen: false,
        moreOpen: false,
        shortcutsOpen: false,
        shortcutsPending: false,
        switcherOpen: false,
      }),
    OpenedComposer: ($) => {
      if (personalPageOf($.props.route) !== null) {
        if ($.props.settingsDialog?.background?._tag === "WorkspacePostsNew") {
          if ($.model.closingSettingsDialog) {
            return $.evolve({
              ...closedComposerState,
              accountMenuOpen: false,
              commandOpen: false,
              commandQuery: "",
              commandSubpage: null,
              mobileMenuOpen: false,
              moreOpen: false,
              switcherOpen: false,
            });
          }

          return $.evolve({
            ...closedComposerState,
            accountMenuOpen: false,
            closingSettingsDialog: true,
            commandOpen: false,
            commandQuery: "",
            commandSubpage: null,
            mobileMenuOpen: false,
            moreOpen: false,
            switcherOpen: false,
          }).run(
            closeSettingsDialogCmd($.props.settingsDialog, $.props.workspaceId, $.props.locale),
          );
        }

        const cmd = pushRouteForPath(`/${$.props.workspaceId}/posts/new`, $.props.locale);
        const next = $.evolve({
          ...closedComposerState,
          accountMenuOpen: false,
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          mobileMenuOpen: false,
          moreOpen: false,
          switcherOpen: false,
        });

        return cmd === null ? next : next.run(cmd).viewTransition(["nav"]);
      }

      if (isComposerRouteOf($.props.route, $.props.settingsDialog) || $.model.composerOpen) {
        return $.evolve({
          accountMenuOpen: false,
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          composerExpandPending: false,
          composerPending: false,
          mobileComposerPending: false,
          mobileMenuOpen: false,
          moreOpen: false,
          switcherOpen: false,
        });
      }

      return $.evolve({
        ...closedComposerState,
        accountMenuOpen: false,
        commandOpen: false,
        commandQuery: "",
        commandSubpage: null,
        composerOpen: true,
        composerSession: (n) => n + 1,
        mobileMenuOpen: false,
        moreOpen: false,
        shortcutsOpen: false,
        shortcutsPending: false,
        switcherOpen: false,
      });
    },
    // The rail's Help, as ? opens it: the command menu on its Help page.
    OpenedHelp: ($) =>
      $.evolve({
        accountMenuOpen: false,
        commandOpen: true,
        commandQuery: "",
        commandSubpage: "help",
        composerPending: false,
        mobileComposerPending: false,
        mobileMenuOpen: false,
        moreOpen: false,
        shortcutsOpen: false,
        shortcutsPending: false,
        switcherOpen: false,
      }),
    OpenedMobileMenu: ($) =>
      $.evolve({
        accountMenuOpen: false,
        mobileComposerPending: false,
        mobileMenuOpen: true,
        moreOpen: false,
        switcherOpen: false,
      }),
    OpenedMore: ($) =>
      $.evolve({
        accountMenuOpen: false,
        mobileMenuOpen: false,
        moreOpen: true,
        switcherOpen: false,
      }),
    OpenedShortcuts: ($) =>
      $.evolve({
        accountMenuOpen: false,
        commandOpen: false,
        commandSubpage: null,
        composerPending: false,
        mobileComposerPending: false,
        mobileMenuOpen: false,
        moreOpen: false,
        shortcutsOpen: true,
        shortcutsPending: false,
        shortcutsQuery: "",
        switcherOpen: false,
      }),
    OpenedSwitcher: ($) => $.evolve({ accountMenuOpen: false, switcherOpen: true }),
    PoppedCommandSubpage: ($) => $.evolve({ commandQuery: "", commandSubpage: null }),
    PressedAgentTab: ($, { chatId }) => {
      const next = pressTab($.model.agentPanel, chatId);

      return $.evolve({ agentPanel: next }).run(
        SaveAgentPanelCommand.make({
          state: next,
          userId: $.props.user.id,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.asNoop),
      );
    },
    RanAccountAction: ($, { action }) => {
      if (action === "theme:system" || action === "theme:light" || action === "theme:dark") {
        const preference =
          action === "theme:dark" ? "dark" : action === "theme:light" ? "light" : "system";

        return $.evolve({
          accountMenuOpen: false,
          mobileMenuOpen: false,
          moreOpen: false,
          switcherOpen: false,
          theme: preference,
        }).run(ApplyWorkspaceThemeCmd.make({ preference }));
      }

      // The contextual sidebar's ⋯ menu: hide the sidebar, as [ does.
      if (action === "action:sidebar") {
        return $.model.sidebarCollapsed
          ? $.evolve({ sidebarCollapsed: false })
          : $.evolve({ sidebarCollapsed: true }).run(SidebarFocusCmd.make({}));
      }

      if (action === "action:shortcuts") {
        return $.evolve({
          accountMenuOpen: false,
          commandOpen: false,
          commandSubpage: null,
          mobileMenuOpen: false,
          moreOpen: false,
          shortcutsOpen: true,
          shortcutsPending: false,
          shortcutsQuery: "",
          switcherOpen: false,
        });
      }

      if (action === "action:signout") {
        return $.evolve({
          accountMenuOpen: false,
          mobileMenuOpen: false,
          moreOpen: false,
          switcherOpen: false,
        }).run(SignOutCommand.make({ redirectTo: "/login" }).pipe(Command.asNoop));
      }

      if (action === "action:support") {
        return $.evolve({
          accountMenuOpen: false,
          mobileMenuOpen: false,
          moreOpen: false,
          switcherOpen: false,
        }).run(OpenSupportChatCmd.make({}));
      }

      if (action === "external:docs") {
        return $.evolve({
          accountMenuOpen: false,
          mobileMenuOpen: false,
          moreOpen: false,
          switcherOpen: false,
        }).run(OpenExternalUrlCmd.make({ url: helpLinkOf("docs", $.props.locale) }));
      }

      if (action.startsWith("nav:")) {
        const cmd = pushRouteForPath(action.slice(4), $.props.locale);

        return cmd === null
          ? $.evolve({
              ...closedComposerState,
              accountMenuOpen: false,
              mobileMenuOpen: false,
              moreOpen: false,
              switcherOpen: false,
            })
          : $.evolve({
              ...closedComposerState,
              accountMenuOpen: false,
              mobileMenuOpen: false,
              moreOpen: false,
              switcherOpen: false,
            })
              .run(cmd)
              .viewTransition(["nav"]);
      }

      return $.evolve({
        accountMenuOpen: false,
        mobileMenuOpen: false,
        moreOpen: false,
        switcherOpen: false,
      });
    },
    RanCommandItem: ($, { value }) => {
      if (
        value === "sub:help" ||
        value === "sub:theme" ||
        value === "sub:workspaces" ||
        value === "sub:post-filters"
      ) {
        const nextSubpage: WorkspaceCommandSubpageId =
          value === "sub:help"
            ? "help"
            : value === "sub:theme"
              ? "theme"
              : value === "sub:workspaces"
                ? "workspaces"
                : "post-filters";

        return $.evolve({ commandQuery: "", commandSubpage: nextSubpage });
      }

      if (value === "action:support") {
        return $.evolve({
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          mobileMenuOpen: false,
        }).run(OpenSupportChatCmd.make({}));
      }

      if (
        value === "external:docs" ||
        value === "external:changelog" ||
        value === "external:status"
      ) {
        const link =
          value === "external:docs" ? "docs" : value === "external:status" ? "status" : "changelog";

        return $.evolve({
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          mobileMenuOpen: false,
        }).run(OpenExternalUrlCmd.make({ url: helpLinkOf(link, $.props.locale) }));
      }

      if (value === "theme:system" || value === "theme:light" || value === "theme:dark") {
        const preference: ThemePreference =
          value === "theme:dark" ? "dark" : value === "theme:light" ? "light" : "system";

        return $.evolve({
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          mobileMenuOpen: false,
          theme: preference,
        }).run(ApplyWorkspaceThemeCmd.make({ preference }));
      }

      if (value === "action:shortcuts") {
        return $.evolve({
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          composerPending: false,
          mobileComposerPending: false,
          mobileMenuOpen: false,
          shortcutsPending: true,
        });
      }

      if (value === "action:new-post") {
        // Never stack ComposerDialog over SettingsDialog (INTERACTIONS.md,
        // Composer Dialog): if SettingsDialog sits over `/posts/new`, close
        // SettingsDialog back to it; otherwise leave SettingsDialog onto full-page
        // `/posts/new` just like any other palette navigation.
        if (personalPageOf($.props.route) !== null) {
          if ($.props.settingsDialog?.background?._tag === "WorkspacePostsNew") {
            const base = $.evolve({
              ...closedComposerState,
              commandOpen: false,
              commandQuery: "",
              commandSubpage: null,
              mobileMenuOpen: false,
              shortcutsPending: false,
            });

            return $.model.closingSettingsDialog
              ? base
              : $.evolve({
                  ...closedComposerState,
                  closingSettingsDialog: true,
                  commandOpen: false,
                  commandQuery: "",
                  commandSubpage: null,
                  mobileMenuOpen: false,
                  shortcutsPending: false,
                }).run(
                  closeSettingsDialogCmd(
                    $.props.settingsDialog,
                    $.props.workspaceId,
                    $.props.locale,
                  ),
                );
          }

          const cmd = pushRouteForPath(`/${$.props.workspaceId}/posts/new`, $.props.locale);
          const next = $.evolve({
            ...closedComposerState,
            commandOpen: false,
            commandQuery: "",
            commandSubpage: null,
            mobileMenuOpen: false,
            shortcutsPending: false,
          });

          return cmd === null ? next : next.run(cmd).viewTransition(["nav"]);
        }

        if (isComposerRouteOf($.props.route, $.props.settingsDialog) || $.model.composerOpen) {
          return $.evolve({
            commandOpen: false,
            commandQuery: "",
            commandSubpage: null,
            composerExpandPending: false,
            composerPending: false,
            mobileComposerPending: false,
            mobileMenuOpen: false,
            shortcutsPending: false,
          });
        }

        return $.evolve({
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          composerExpandPending: false,
          composerPending: true,
          mobileComposerPending: false,
          mobileMenuOpen: false,
          shortcutsPending: false,
        });
      }

      if (value.startsWith("nav:")) {
        const cmd = pushRouteForPath(value.slice(4), $.props.locale);

        return cmd === null
          ? $.evolve({
              ...closedComposerState,
              commandOpen: false,
              commandQuery: "",
              commandSubpage: null,
              mobileMenuOpen: false,
            })
          : $.evolve({
              ...closedComposerState,
              commandOpen: false,
              commandQuery: "",
              commandSubpage: null,
              mobileMenuOpen: false,
            })
              .run(cmd)
              .viewTransition(["nav"]);
      }

      return $.evolve({
        commandOpen: false,
        commandQuery: "",
        commandSubpage: null,
        mobileMenuOpen: false,
      });
    },
    RequestedCloseComposer: ($) => {
      if (!$.model.composerOpen || $.model.composerSubmitting) {
        return $.model;
      }

      if ($.model.composerDirty) {
        return $.evolve({
          composerDiscardAction: "close" as const,
          composerDiscardOpen: true,
        });
      }

      return $.evolve(closedComposerState);
    },
    RequestedComposerFromMobileMenu: ($) => {
      if (
        personalPageOf($.props.route) !== null ||
        isComposerRouteOf($.props.route, $.props.settingsDialog) ||
        $.model.composerOpen
      ) {
        return $.evolve({
          accountMenuOpen: false,
          mobileComposerPending: false,
          mobileMenuOpen: false,
          moreOpen: false,
          switcherOpen: false,
        });
      }

      if ($.model.mobileMenuOpen) {
        return $.evolve({
          accountMenuOpen: false,
          composerExpandPending: false,
          composerPending: false,
          mobileComposerPending: true,
          mobileMenuOpen: false,
          moreOpen: false,
          shortcutsPending: false,
          switcherOpen: false,
        });
      }

      return $.evolve({
        ...closedComposerState,
        accountMenuOpen: false,
        commandOpen: false,
        commandQuery: "",
        commandSubpage: null,
        composerOpen: true,
        composerSession: (n) => n + 1,
        mobileMenuOpen: false,
        moreOpen: false,
        shortcutsOpen: false,
        shortcutsPending: false,
        switcherOpen: false,
      });
    },
    RequestedExpandComposer: ($) => {
      if (!$.model.composerOpen || $.model.composerSubmitting) {
        return $.model;
      }

      if ($.model.composerDirty) {
        return $.evolve({
          composerDiscardAction: "expand" as const,
          composerDiscardOpen: true,
        });
      }

      return $.evolve({
        ...closedComposerState,
        composerExpandPending: true,
      });
    },
    // The palette's Keyboard shortcuts or New post opens its modal once the
    // palette has settled closed: its popup is gone and the kit has given focus
    // back to what had it before the palette, so closing the next modal gives
    // focus back there too (INTERACTIONS.md, Command Palette).
    SettledCommandMenu: ($, { open }) => {
      if (open || $.model.commandOpen) {
        return $.model;
      }

      if ($.model.composerPending) {
        return personalPageOf($.props.route) !== null ||
          isComposerRouteOf($.props.route, $.props.settingsDialog) ||
          $.model.composerOpen
          ? $.evolve({ composerPending: false })
          : $.evolve({
              ...closedComposerState,
              accountMenuOpen: false,
              composerOpen: true,
              composerSession: (n) => n + 1,
              mobileMenuOpen: false,
              moreOpen: false,
              shortcutsOpen: false,
              shortcutsPending: false,
              switcherOpen: false,
            });
      }

      if ($.model.shortcutsPending) {
        return $.evolve({
          accountMenuOpen: false,
          mobileMenuOpen: false,
          shortcutsOpen: true,
          shortcutsPending: false,
          shortcutsQuery: "",
          switcherOpen: false,
        });
      }

      return $.model;
    },
    // Expand pushes `/posts/new` only once the modal has faded out and unmounted
    // so full-page `PostComposerPage` never duplicates DOM IDs or races focus.
    SettledComposer: ($, { open }) => {
      if (open || $.model.composerOpen || !$.model.composerExpandPending) {
        return $.model;
      }

      const cleared = $.evolve({ composerExpandPending: false });
      const cmd = pushRouteForPath(`/${$.props.workspaceId}/posts/new`, $.props.locale);

      return cmd === null ? cleared : cleared.run(cmd).viewTransition(["nav"]);
    },
    // Mobile drawer's "New post" opens the composer modal once the drawer has
    // settled closed and restored focus to the header menu button.
    SettledMobileMenu: ($, { open }) => {
      if (open || $.model.mobileMenuOpen || !$.model.mobileComposerPending) {
        return $.model;
      }

      if (
        personalPageOf($.props.route) !== null ||
        isComposerRouteOf($.props.route, $.props.settingsDialog) ||
        $.model.composerOpen
      ) {
        return $.evolve({ mobileComposerPending: false });
      }

      return $.evolve({
        ...closedComposerState,
        accountMenuOpen: false,
        commandOpen: false,
        commandQuery: "",
        commandSubpage: null,
        composerOpen: true,
        composerSession: (n) => n + 1,
        mobileMenuOpen: false,
        moreOpen: false,
        shortcutsOpen: false,
        shortcutsPending: false,
        switcherOpen: false,
      });
    },
    StopImpersonatingFailed: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ stoppingImpersonation: false }).run(
        ShowToastCommand.make({
          id: "stop-impersonation-failed",
          title: tr.t("Impersonation.stopFailed"),
          type: "error",
        }).pipe(Command.asNoop),
      );
    },
    SyncedRoute: ($, { routeKey }) =>
      $.model.routeKey === routeKey
        ? $.model
        : $.evolve({
            ...closedComposerState,
            routeKey,
          }),
    SyncedTheme: ($, { preference }) => $.evolve({ theme: preference }),
    ToggledAgentPanel: ($) => {
      const next = toggleAgent($.model.agentPanel);

      return $.evolve({ agentPanel: next }).run(
        SaveAgentPanelCommand.make({
          state: next,
          userId: $.props.user.id,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.asNoop),
      );
    },
    ToggledMobileMenu: ($) =>
      $.evolve({
        accountMenuOpen: false,
        mobileComposerPending: false,
        mobileMenuOpen: (open) => !open,
        moreOpen: false,
        switcherOpen: false,
      }),
    ToggledSidebar: ($) =>
      $.model.sidebarCollapsed
        ? $.evolve({ sidebarCollapsed: false })
        : $.evolve({ sidebarCollapsed: true }).run(SidebarFocusCmd.make({})),
    ChangedRailTooltip: ($, { tooltip }) => $.evolve({ railTooltip: tooltip }),
    LostSidebarFocus: ($) =>
      $.run(HtmlCommand.focus(WorkspaceHeading, (found) => found).pipe(Command.asNoop)),
    TriggeredKeymapBinding: ($, { id }) => {
      if (id === "close-agent-panel") {
        const next = minimize($.model.agentPanel);

        return $.evolve({ agentPanel: next }).run(
          SaveAgentPanelCommand.make({
            state: next,
            userId: $.props.user.id,
            workspaceId: $.props.workspaceId,
          }).pipe(Command.asNoop),
        );
      }

      if (id === "palette") {
        return $.evolve({
          commandOpen: (open) => !open,
          commandQuery: "",
          commandSubpage: null,
          composerPending: false,
          mobileComposerPending: false,
          shortcutsOpen: false,
          shortcutsPending: false,
        });
      }

      if (id === "shortcuts") {
        return $.evolve({
          commandOpen: false,
          commandSubpage: null,
          composerPending: false,
          mobileComposerPending: false,
          shortcutsOpen: (open) => !open,
          shortcutsPending: false,
          shortcutsQuery: "",
        });
      }

      if (id === "help") {
        return $.evolve({
          commandOpen: true,
          commandQuery: "",
          commandSubpage: "help",
          composerPending: false,
          mobileComposerPending: false,
          shortcutsOpen: false,
          shortcutsPending: false,
        });
      }

      if (id === "agent") {
        const next = toggleAgent($.model.agentPanel);

        return $.evolve({ agentPanel: next }).run(
          SaveAgentPanelCommand.make({
            state: next,
            userId: $.props.user.id,
            workspaceId: $.props.workspaceId,
          }).pipe(Command.asNoop),
        );
      }

      if (id === "sidebar") {
        return $.run(SidebarKeyCmd.make({}));
      }

      if (id === "new-post") {
        if (
          personalPageOf($.props.route) !== null ||
          isComposerRouteOf($.props.route, $.props.settingsDialog) ||
          $.model.composerOpen
        ) {
          return $.model;
        }

        return $.evolve({
          ...closedComposerState,
          accountMenuOpen: false,
          commandOpen: false,
          commandQuery: "",
          commandSubpage: null,
          composerOpen: true,
          composerSession: (n) => n + 1,
          mobileMenuOpen: false,
          moreOpen: false,
          shortcutsOpen: false,
          shortcutsPending: false,
          switcherOpen: false,
        });
      }

      if (id.startsWith("nav:")) {
        const cmd = pushRouteForPath(id.slice(4), $.props.locale);

        return cmd === null
          ? $.model
          : $.evolve(closedComposerState).run(cmd).viewTransition(["nav"]);
      }

      return $.model;
    },
    // The dialog has faded out, or opened again: closing may be asked anew.
    SettledSettingsDialog: ($) =>
      $.model.closingSettingsDialog ? $.evolve({ closingSettingsDialog: false }) : $.model,
    TwoStepRequired: ($) => $.evolve({ twoStepRequired: true }),
    WidenedPastSidebar: ($) =>
      $.model.mobileMenuOpen
        ? $.evolve({
            accountMenuOpen: false,
            mobileComposerPending: false,
            mobileMenuOpen: false,
            moreOpen: false,
            switcherOpen: false,
          }).run(HtmlCommand.focus(WorkspaceHeading, (found) => found).pipe(Command.asNoop))
        : $.model,
  },
  view: (h, model) => {
    const { locale, origin, user, workspaceId: wsId } = h.props;
    const tr = createTranslator(locale);
    // The person's own pages open in the settings dialog over the page they
    // were on, or over Home when their address was opened directly; the
    // frame and its page are that page's (DESIGN.md, Dialogs: Settings dialog).
    const settingsDialog = h.props.settingsDialog;
    const settingsDialogOpen = personalPageOf(h.props.route) !== null;
    const route = settingsDialogOpen
      ? (settingsDialog?.background ?? AppRoute.WorkspaceHome({ params: { workspaceId: wsId } }))
      : h.props.route;
    const pathname = route._tag === "Home" ? `/${wsId}` : AppRoute.print(route);
    // The personal page in the dialog: the one asked for, or while the dialog
    // fades out, the last one shown.
    const settingsPage = settingsDialogOpen ? h.props.route : (settingsDialog?.page ?? null);

    const membersRole = Option.flatMap(AsyncResult.value(h.queries.members), (snapshot) =>
      Option.flatMap(snapshot.state, (s) => Option.fromUndefinedOr(s.members[user.id])),
    );
    const workspacesRole = Option.flatMap(AsyncResult.value(h.queries.workspaces), (list) =>
      Option.fromUndefinedOr(list.workspaces.find((w) => w.workspaceId === wsId)?.role),
    );
    const role = Option.orElse(membersRole, () => workspacesRole);
    const permissionsPending =
      Option.isNone(role) &&
      (AsyncResult.isInitial(h.queries.members) ||
        AsyncResult.isInitial(h.queries.workspaces) ||
        h.queries.members.waiting ||
        h.queries.workspaces.waiting);

    const permissions = Option.match(role, {
      onNone: () => [],
      onSome: (memberRole) => permissionsFor(memberRole, user.impersonatedBy !== null),
    });

    const permissionSet = new Set(permissions);
    const canCreate = permissionSet.has("post:schedule") || permissionSet.has("post:write");
    const canAskAgent = permissionSet.has("assistant:use");

    const workspacesList = Option.match(AsyncResult.value(h.queries.workspaces), {
      onNone: () => [{ name: wsId, workspaceId: wsId }],
      onSome: (list) =>
        list.workspaces.length > 0
          ? list.workspaces.map((w) => ({ name: w.name, workspaceId: w.workspaceId }))
          : [{ name: wsId, workspaceId: wsId }],
    });

    const workspaceName = workspacesList.find((w) => w.workspaceId === wsId)?.name ?? wsId;
    // Home titles the page with the name: `null` (a skeleton) until the list
    // has this workspace, never the id in its place.
    const homeWorkspaceName = Option.match(AsyncResult.value(h.queries.workspaces), {
      onNone: () => null,
      onSome: (list) => list.workspaces.find((w) => w.workspaceId === wsId)?.name ?? null,
    });

    const unreadNotifications = Option.match(AsyncResult.value(h.queries.unread), {
      onNone: () => 0,
      onSome: (u) => u.count,
    });

    const twoStepBanner = model.twoStepRequired
      ? h.div.class("hairline-b bg-muted/40 px-4 py-2").children(
          h.div.class("mx-auto flex max-w-4xl items-center justify-between gap-3").children(
            uiAlert(h, {
              description: tr.t("Refusals.SecondStepRequired"),
              variant: "destructive",
            }),
            h.div.class("flex shrink-0 items-center gap-2").children(
              uiLinkButton(h, {
                href: localizePath(`/${wsId}/settings/account/security`, locale),
                size: "xs",
                variant: "outline",
              }).children(tr.t("WorkspaceShell.pages.accountSecurity")),
              uiButton(h, {
                onPress: WorkspaceMsg.DismissedTwoStepBanner(),
                size: "xs",
                variant: "ghost",
              }).children(tr.t("ChannelsPage.cancel")),
            ),
          ),
        )
      : null;

    const canCloseAgentWithEscape =
      model.agentPanel.shown !== null &&
      !model.commandOpen &&
      !model.composerOpen &&
      !model.composerDiscardOpen &&
      !model.shortcutsOpen &&
      !model.switcherOpen &&
      !model.accountMenuOpen &&
      !model.mobileMenuOpen &&
      !model.moreOpen;

    const keymapBindings = [
      ...workspaceKeymapBindings({
        canAskAgent,
        canCreate,
        permissions,
        shortcutsOpen: model.shortcutsOpen,
        workspaceId: wsId,
      }),
      {
        id: "sidebar",
        keys: ["["] as const,
        scope: "global" as const,
      },
      ...(canCloseAgentWithEscape
        ? [
            {
              id: "close-agent-panel",
              keys: ["Escape"] as const,
              scope: "global" as const,
              whileTyping: true,
            },
          ]
        : []),
    ];

    const commandItems = workspaceCommandItems({
      canContactSupport:
        (h.props.supportWebsiteId ?? null) !== null && user.impersonatedBy === null,
      canCreate,
      permissions,
      subpage: model.commandSubpage,
      tr,
      workspaceId: wsId,
      workspaces: workspacesList,
    });

    const commandSubpageMeta =
      model.commandSubpage === null
        ? null
        : {
            id: model.commandSubpage,
            title:
              model.commandSubpage === "help"
                ? tr.t("CommandMenu.groups.help")
                : model.commandSubpage === "theme"
                  ? tr.t("CommandMenu.groups.appearance")
                  : model.commandSubpage === "workspaces"
                    ? tr.t("CommandMenu.groups.workspaces")
                    : tr.t("WorkspaceShell.pages.posts"),
          };

    const shortcutGroups = workspaceShortcutGroups({
      canAskAgent,
      canCreate,
      permissions,
      tr,
      workspaceId: wsId,
    });

    const serverMeasurement = h.props.measurement ?? null;
    const effectiveConsent =
      serverMeasurement === null
        ? null
        : consentNow(
            { consent: serverMeasurement.consent, decidedAt: serverMeasurement.decidedAt },
            model.measurementChosen === null
              ? null
              : {
                  consent: model.measurementChosen.consent,
                  decidedAt: model.measurementChosen.decidedAt,
                  over: {
                    consent: model.measurementChosen.overConsent,
                    decidedAt: model.measurementChosen.overDecidedAt,
                  },
                },
          );
    const privacySignals = browserPrivacySignals();
    const showConsentCard = asksConsent(
      effectiveConsent === null
        ? null
        : {
            consent: effectiveConsent.consent,
            untracked: privacySignals.doNotTrack || privacySignals.globalPrivacyControl,
          },
    );

    // A personal page, drawn in the settings dialog's page pane, keyed so
    // another page starts at the top. The Notifications list has no page
    // title of its own: the dialog's pane gives it the settings page's.
    const settingsPageView = (page: AppRouteValue) => {
      const pagePath = AppRoute.print(page);

      switch (page._tag) {
        case "WorkspaceNotifications": {
          return h.div
            .key("settings-dialog-notifications")
            .class("flex flex-col")
            .children(
              h.div
                .class("w-full px-4 pt-6 pb-3 sm:px-6 sm:pt-10")
                .children(
                  h.div
                    .class("mx-auto w-full max-w-160")
                    .children(
                      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.notifications") }),
                    ),
                ),
              NotificationsPage(h, {
                key: `notifications-${wsId}`,
                props: { locale, userId: user.id, workspaceId: wsId },
              }),
            );
        }

        case "WorkspaceSettingsNotifications": {
          return NotificationSettingsPage(h, {
            key: `settings-notif-${wsId}`,
            props: { locale, userId: user.id, workspaceId: wsId },
          });
        }

        case "WorkspaceSettingsAccount": {
          return h.div
            .key("settings-dialog-account")
            .children(renderAccountProfilePage(h, { locale, user, workspaceId: wsId }));
        }

        case "WorkspaceSettingsAccountPreferences": {
          return AccountPreferencesPage(h, {
            key: `settings-prefs-${wsId}`,
            props: { locale, pathname: pagePath },
          });
        }

        case "WorkspaceSettingsAccountSecurity": {
          return AccountSecurityPage(h, {
            key: `settings-security-${wsId}`,
            props: { locale, pathname: pagePath },
          });
        }

        case "WorkspaceSettingsAgent":
        case "WorkspaceSettingsAgentSkillNew":
        case "WorkspaceSettingsAgentSkill": {
          return AgentSettingsPage(h, {
            key: `settings-agent-${wsId}`,
            props: { locale, userId: user.id, workspaceId: wsId },
          });
        }

        default: {
          return null;
        }
      }
    };

    const settingsDialogView = SettingsDialog(h, {
      key: `settings-dialog-${wsId}`,
      onEmit: (event) =>
        event._tag === "Followed"
          ? WorkspaceMsg.FollowedSettingsLink({ href: event.href })
          : event._tag === "Settled"
            ? WorkspaceMsg.SettledSettingsDialog({ open: event.open })
            : WorkspaceMsg.ClosedSettingsDialog(),
      props: {
        locale,
        open: settingsDialogOpen,
        pathname:
          settingsPage === null ? `/${wsId}/settings/account` : AppRoute.print(settingsPage),
        pending: permissionsPending,
        permissions,
        unreadNotifications,
        workspaceId: wsId,
      },
      slots: { content: settingsPage === null ? null : settingsPageView(settingsPage) },
    });

    const composerDialogOpen =
      model.composerOpen && route._tag !== "WorkspacePostsNew" && !settingsDialogOpen;

    const composerDiscardDialogView = uiAlertDialog(h, {
      busy: model.composerSubmitting,
      cancelLabel: tr.t("Posts.Composer.keepEditing"),
      confirmLabel: tr.t("Posts.Composer.discardUnsavedConfirm"),
      description: tr.t("Posts.Composer.discardUnsavedDescription"),
      destructive: true,
      key: `composer-discard-${wsId}`,
      onCancel: () => WorkspaceMsg.CancelledDiscardComposer(),
      onConfirm: () => WorkspaceMsg.ConfirmedDiscardComposer(),
      open: model.composerDiscardOpen && composerDialogOpen,
      title: tr.t("Posts.Composer.discardUnsavedTitle"),
    });

    const composerDialogView = uiComposerDialog(h, {
      body: [
        PostComposerPage(h, {
          key: `composer-modal-${wsId}-${String(model.composerSession)}`,
          onEmit: (event) =>
            event._tag === "DirtyChanged"
              ? WorkspaceMsg.ChangedComposerDirty({ dirty: event.dirty })
              : event._tag === "SubmittingChanged"
                ? WorkspaceMsg.ChangedComposerSubmitting({ submitting: event.submitting })
                : WorkspaceMsg.CommittedComposer({
                    postId: event.postId,
                    toastTitle: event.toastTitle,
                  }),
          props: {
            locale,
            permissions,
            presentation: "modal",
            userId: user.id,
            workspaceId: wsId,
          },
        }),
        composerDiscardDialogView,
      ],
      closeLabel: tr.t("Shortcuts.close"),
      expandLabel: tr.t("Posts.Composer.expandDialog"),
      key: `composer-dialog-${wsId}`,
      onClose: () => WorkspaceMsg.RequestedCloseComposer(),
      onExpand: () => WorkspaceMsg.RequestedExpandComposer(),
      onSettled: (open) => WorkspaceMsg.SettledComposer({ open }),
      open: composerDialogOpen,
      title: tr.t("Posts.Composer.newTitle"),
    });

    // Every route sits under `PostActions`, `InboxListPrefs` and
    // `AgentNewChat`, so the frame keeps one shape from route to route: a
    // post's ⋯ menu in the location header and its page in the main both
    // read the first (pages/posts/post-actions.ts); the inbox's and the
    // agent's lists in the contextual sidebar and their pages in the main
    // share the others (shell/context-lists.ts).
    const inInbox =
      route._tag === "WorkspaceInbox" ||
      route._tag === "WorkspaceInboxThread" ||
      route._tag === "WorkspaceInboxReview" ||
      route._tag === "WorkspaceInboxMessage";

    const wrap = <R, RL = never, RT = never>(
      inner: View.Content<typeof WorkspaceMsg.Type, R>,
      header?: {
        readonly actions?: View.Content<typeof WorkspaceMsg.Type, R>;
        readonly title?: View.Input<typeof WorkspaceMsg.Type, RT>;
        readonly titleIsIdentifier?: boolean;
        readonly titleDetail?: View.Input<typeof WorkspaceMsg.Type, R>;
        readonly titleAccessory?: View.Input<typeof WorkspaceMsg.Type, R>;
        /** The inbox's or the agent's list, for the contextual sidebar and the drawer. */
        readonly contextList?: (
          surface: ContextListSurface,
          menu: View.Input<typeof WorkspaceMsg.Type>,
        ) => View.Input<typeof WorkspaceMsg.Type, RL>;
      },
    ) =>
      PostActions(h, {
        key: `post-actions-${wsId}`,
        props: { locale, workspaceId: wsId },
        view: () =>
          InboxListPrefs(h, {
            key: `inbox-list-prefs-${wsId}`,
            props: { active: inInbox },
            view: () =>
              AgentNewChat(h, {
                key: `agent-new-chat-${wsId}`,
                props: {},
                view: () =>
                  KeymapProvider(h, {
                    key: `keymap-${wsId}`,
                    onEmit: (event) =>
                      event._tag === "Triggered"
                        ? WorkspaceMsg.TriggeredKeymapBinding({ id: event.id })
                        : undefined,
                    props: {
                      bindings: keymapBindings,
                      timeoutMs: 750,
                    },
                    view: (keymap) =>
                      keymap.root(h.div.class("contents")).children(
                        workspaceFrame(
                          h,
                          {
                            accountMenuOpen: model.accountMenuOpen,
                            ...(header?.actions !== undefined ? { actions: header.actions } : {}),
                            ...(header?.title !== undefined
                              ? { pageTitleOverride: header.title }
                              : {}),
                            ...(header?.titleIsIdentifier === true
                              ? { titleIsIdentifier: true }
                              : {}),
                            ...(header?.titleDetail !== undefined
                              ? { titleDetail: header.titleDetail }
                              : {}),
                            ...(header?.titleAccessory !== undefined
                              ? { titleAccessory: header.titleAccessory }
                              : {}),
                            ...(header?.contextList !== undefined
                              ? { contextList: header.contextList }
                              : {}),
                            headingRef: WorkspaceHeading,
                            agentPanel: model.agentPanel,
                            agentPanelOpen: model.agentPanel.shown !== null,
                            locale,
                            mobileMenuOpen: model.mobileMenuOpen,
                            moreOpen: model.moreOpen,
                            onRailTooltip: (tooltip) =>
                              WorkspaceMsg.ChangedRailTooltip({ tooltip }),
                            railTooltip: model.railTooltip,
                            notice:
                              showConsentCard &&
                              h.aside
                                .attrs({
                                  "aria-label": tr.t("Measurement.card.title"),
                                  role: "region",
                                })
                                .class(
                                  "hairline-b flex flex-wrap items-center justify-between gap-3 bg-popover px-4 py-2 text-ui-xs",
                                )
                                .children(
                                  h.div
                                    .class(
                                      "flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1",
                                    )
                                    .children(
                                      h.span
                                        .class("font-medium text-foreground")
                                        .children(tr.t("Measurement.card.title")),
                                      h.span
                                        .class("leading-relaxed text-ink-tertiary")
                                        .children(tr.t("Measurement.card.text")),
                                      model.measurementError &&
                                        uiAlert(h, {
                                          description: tr.t("Measurement.card.failed"),
                                          variant: "destructive",
                                        }),
                                    ),
                                  h.div.class("flex shrink-0 items-center gap-2").children(
                                    uiButton(h, {
                                      disabled: model.measurementSaving,
                                      onPress: WorkspaceMsg.ChosenMeasurement({
                                        choice: "refused",
                                      }),
                                      size: "xs",
                                      variant: "outline",
                                    }).children(tr.t("Measurement.card.refuse")),
                                    uiButton(h, {
                                      disabled: model.measurementSaving,
                                      onPress: WorkspaceMsg.ChosenMeasurement({
                                        choice: "granted",
                                      }),
                                      size: "xs",
                                      variant: "brand",
                                    }).children(tr.t("Measurement.card.allow")),
                                  ),
                                ),
                            agentPanelPage: (chatId) =>
                              AgentPage(h, {
                                key: `agent-drawer-${wsId}-${chatId ?? "new"}`,
                                onEmit: (event) =>
                                  event._tag === "StartedChat"
                                    ? WorkspaceMsg.AdoptedAgentChat({ chatId: event.chatId })
                                    : undefined,
                                props: {
                                  chatId,
                                  compact: true,
                                  locale,
                                  userId: user.id,
                                  workspaceId: wsId,
                                },
                              }),
                            onChangeTheme: (preference) =>
                              WorkspaceMsg.ChangedTheme({ preference }),
                            onCloseAccountMenu: () => WorkspaceMsg.ClosedAccountMenu(),
                            onCloseAgentPanel: WorkspaceMsg.ClosedAgentPanel(),
                            onCloseAgentTab: (chatId) => WorkspaceMsg.ClosedAgentTab({ chatId }),
                            onCloseMobileMenu: WorkspaceMsg.ClosedMobileMenu(),
                            onCloseSwitcher: () => WorkspaceMsg.ClosedSwitcher(),
                            onCreateWorkspace: WorkspaceMsg.NavigatedToPath({ path: "/create" }),
                            ...(canCreate
                              ? {
                                  onNewPost: WorkspaceMsg.OpenedComposer(),
                                  onNewPostFromMobileMenu:
                                    WorkspaceMsg.RequestedComposerFromMobileMenu(),
                                }
                              : {}),
                            onOpenAccountMenu: () => WorkspaceMsg.OpenedAccountMenu(),
                            onOpenCommandMenu: WorkspaceMsg.OpenedCommandMenu(),
                            onCloseMore: WorkspaceMsg.ClosedMore(),
                            onOpenHelp: WorkspaceMsg.OpenedHelp(),
                            onOpenMobileMenu: WorkspaceMsg.OpenedMobileMenu(),
                            onOpenMore: WorkspaceMsg.OpenedMore(),
                            onOpenShortcuts: WorkspaceMsg.OpenedShortcuts(),
                            onOpenSwitcher: () => WorkspaceMsg.OpenedSwitcher(),
                            onPressAgentTab: (chatId) => WorkspaceMsg.PressedAgentTab({ chatId }),
                            onSelectAccountAction: (action) =>
                              WorkspaceMsg.RanAccountAction({ action }),
                            onSelectWorkspace: (nextId) =>
                              WorkspaceMsg.NavigatedToPath({ path: `/${nextId}` }),
                            onSettledMobileMenu: (open) => WorkspaceMsg.SettledMobileMenu({ open }),
                            onStopImpersonating: WorkspaceMsg.ClickedStopImpersonating(),
                            ...(canAskAgent
                              ? { onToggleAgentPanel: WorkspaceMsg.ToggledAgentPanel() }
                              : {}),
                            onToggleSidebar: WorkspaceMsg.ToggledSidebar(),
                            overlays: [
                              uiCommand(h, {
                                emptyText:
                                  model.commandQuery.trim() === ""
                                    ? tr.t("CommandMenu.placeholder")
                                    : tr.t("CommandMenu.empty", {
                                        query: model.commandQuery.trim(),
                                      }),
                                items: commandItems,
                                key: `workspace-command-${wsId}`,
                                onClose: () => WorkspaceMsg.ClosedCommandMenu(),
                                onPopSubpage: () => WorkspaceMsg.PoppedCommandSubpage(),
                                onQueryChange: (query) =>
                                  WorkspaceMsg.ChangedCommandQuery({ query }),
                                onSelect: (value) => WorkspaceMsg.RanCommandItem({ value }),
                                onSettled: (open) => WorkspaceMsg.SettledCommandMenu({ open }),
                                open: model.commandOpen,
                                placeholder: tr.t("CommandMenu.placeholder"),
                                query: model.commandQuery,
                                scopeBackLabel: tr.t("CommandMenu.backToAll"),
                                subpage: commandSubpageMeta,
                                title: tr.t("CommandMenu.title"),
                              }),
                              uiShortcutSheet(h, {
                                closeLabel: tr.t("Shortcuts.close"),
                                emptyText: tr.t("Shortcuts.empty", {
                                  query: model.shortcutsQuery.trim(),
                                }),
                                groups: shortcutGroups,
                                key: `workspace-shortcuts-${wsId}`,
                                onClose: () => WorkspaceMsg.ClosedShortcuts(),
                                onQueryChange: (query) =>
                                  WorkspaceMsg.ChangedShortcutsQuery({ query }),
                                open: model.shortcutsOpen,
                                query: model.shortcutsQuery,
                                searchLabel: tr.t("Shortcuts.search"),
                                thenLabel: tr.t("Shortcuts.then"),
                                title: tr.t("Shortcuts.title"),
                              }),
                            ],
                            pathname,
                            permissions,
                            permissionsPending,
                            sidebarCollapsed: model.sidebarCollapsed,
                            stoppingImpersonation: model.stoppingImpersonation,
                            supportUnread: model.supportUnread,
                            supportWebsiteId: h.props.supportWebsiteId ?? null,
                            switcherOpen: model.switcherOpen,
                            theme: model.theme,
                            tr,
                            unreadNotifications,
                            user,
                            workspaceId: wsId,
                            workspaceName,
                            workspaces: workspacesList.map((w) => ({
                              active: w.workspaceId === wsId,
                              id: w.workspaceId,
                              name: w.name,
                            })),
                          },
                          // The settings dialog and composer dialog draw in the
                          // top layer, wherever they sit; here their pages'
                          // requirements join the page's.
                          h.div
                            .class("flex h-full flex-col")
                            .children(twoStepBanner, inner, settingsDialogView, composerDialogView),
                        ),
                      ),
                  }),
              }),
          }),
      });

    switch (route._tag) {
      case "Home":
      case "WorkspaceHome": {
        return wrap(
          WorkspaceHomePage(h, {
            key: `home-${wsId}`,
            props: {
              canAskAgent,
              canCreate,
              locale,
              origin,
              workspaceId: wsId,
              workspaceName: homeWorkspaceName,
            },
          }),
        );
      }

      case "WorkspacePlatforms": {
        return wrap(
          PlatformsPage(h, {
            key: `platforms-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceChannels": {
        return wrap(
          ChannelsPage(h, {
            key: `channels-${wsId}`,
            props: {
              initialDirection: route.search.direction ?? null,
              initialFeature: route.search.feature ?? null,
              initialOrder: route.search.order ?? null,
              initialPlatform: route.search.platform ?? null,
              initialQuery: route.search.q ?? null,
              initialType: route.search.type ?? null,
              initialView: route.search.view ?? null,
              locale,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspaceChannelsNew": {
        return wrap(
          NewChannelPage(h, {
            key: `channels-new-${wsId}`,
            props: { locale, platform: null, reconnectAccountId: null, workspaceId: wsId },
          }),
          // The header's h1 says what the page's h2 says.
          { title: tr.t("ChannelsPage.catalogue.title") },
        );
      }

      case "WorkspaceChannelsNewPlatform": {
        // The last crumb names the platform; an unknown one keeps "Platform".
        const platform = connectPlatformOf(route.params.platform);

        return wrap(
          NewChannelPage(h, {
            key: `channels-new-${wsId}-${route.params.platform}`,
            props: {
              locale,
              platform: route.params.platform,
              reconnectAccountId: route.search.reconnect ?? null,
              workspaceId: wsId,
            },
          }),
          Option.isSome(platform) ? { title: platformNameOf(tr, platform.value) } : undefined,
        );
      }

      case "WorkspacePosts":
      case "WorkspaceDrafts":
      case "WorkspaceApprovals":
      case "WorkspaceCalendar": {
        const initialTab =
          route._tag === "WorkspaceDrafts"
            ? "drafts"
            : route._tag === "WorkspaceApprovals"
              ? "approvals"
              : route._tag === "WorkspacePosts"
                ? (route.search.tab ?? "all")
                : "all";

        const initialLayout =
          route._tag === "WorkspaceCalendar" ||
          (route._tag === "WorkspacePosts" && route.search.layout === "calendar")
            ? ("calendar" as const)
            : ("list" as const);

        const initialChannel =
          route._tag === "WorkspacePosts" || route._tag === "WorkspaceCalendar"
            ? (route.search.channel ?? null)
            : null;
        const initialGroupBy =
          route._tag === "WorkspacePosts" ? (route.search.group ?? null) : null;
        const initialStatus =
          route._tag === "WorkspacePosts" ? (route.search.status ?? null) : null;
        const initialOutcome =
          route._tag === "WorkspacePosts" ? (route.search.outcome ?? null) : null;
        const initialQuery =
          route._tag === "WorkspacePosts" || route._tag === "WorkspaceCalendar"
            ? (route.search.q ?? null)
            : null;
        const initialQueue =
          route._tag === "WorkspacePosts" || route._tag === "WorkspaceCalendar"
            ? (route.search.queue ?? null)
            : null;
        const initialSort = route._tag === "WorkspacePosts" ? (route.search.sort ?? null) : null;
        const initialTag =
          route._tag === "WorkspacePosts" || route._tag === "WorkspaceCalendar"
            ? (route.search.tag ?? null)
            : null;

        const defaultLayout =
          route._tag === "WorkspaceCalendar" ? ("calendar" as const) : ("list" as const);

        const importHref = localizePath(`/${wsId}/posts/import`, locale);
        const showImportAction = showsPostsImportHeaderAction(route);

        // Keep one PostsPage instance per workspace so Router.replace on tab,
        // filter, sort, grouping, or layout changes updates in place without
        // remounting open popovers or losing focus (PostsPage's
        // `posts-view-address` subscription syncs Back/Forward too).
        return wrap(
          PostsPage(h, {
            key: `posts-${wsId}`,
            onEmit: (event) =>
              event._tag === "RequestedNewPost" ? WorkspaceMsg.OpenedComposer() : undefined,
            props: {
              composerModal: canCreate,
              defaultLayout,
              initialChannel,
              initialGroupBy,
              initialLayout,
              initialOutcome,
              initialQuery,
              initialQueue,
              initialSort,
              initialStatus,
              initialTab,
              initialTag,
              locale,
              workspaceId: wsId,
            },
          }),
          showImportAction
            ? {
                actions: h.div.class("flex items-center gap-1.5").children(
                  h.span.class("hidden sm:inline-flex").children(
                    uiLinkButton(h, {
                      href: importHref,
                      size: "xs",
                      variant: "outline",
                    }).children(icon(h, Upload, "size-3.5"), tr.t("Posts.List.importPosts")),
                  ),
                  TooltipTrigger(h, {
                    key: `posts-import-mobile-${wsId}`,
                    props: {
                      className: buttonClasses("outline", "icon-xs"),
                      href: importHref,
                      label: tr.t("Posts.List.importPosts"),
                      side: "bottom",
                      slot: "header-icon-action",
                      wrapperClassName: "inline-flex sm:hidden",
                    },
                    slots: {
                      content: icon(h, Upload, "size-3.5"),
                    },
                  }),
                ),
              }
            : undefined,
        );
      }

      case "WorkspacePostsNew": {
        const initialChannel = route.search.channel ?? null;
        const initialDate = route.search.date ?? null;
        const initialMedia = route.search.media ?? null;

        return wrap(
          PostComposerPage(h, {
            key: `post-new-${wsId}-${initialChannel ?? ""}-${initialDate ?? ""}-${initialMedia ?? ""}`,
            props: {
              initialChannel,
              initialDate,
              initialMedia,
              locale,
              permissions,
              userId: user.id,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspacePostDetail": {
        const postProps = { locale, postId: route.params.postId, workspaceId: wsId };

        return wrap(PostDetailPage(h, { key: `post-${route.params.postId}`, props: postProps }), {
          title: shortPostCode(route.params.postId),
          titleAccessory: PostDetailMenu(h, {
            key: `post-menu-${route.params.postId}`,
            props: postProps,
          }),
          titleDetail: PostDetailTitle(h, {
            key: `post-title-${route.params.postId}`,
            props: postProps,
          }),
          titleIsIdentifier: true,
        });
      }

      case "WorkspacePostsImport": {
        return wrap(
          PostImportPage(h, {
            key: `posts-import-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceMedia": {
        return wrap(
          MediaPage(h, {
            key: `media-${wsId}`,
            props: {
              initialKind: route.search.kind ?? null,
              initialLayout: route.search.layout ?? null,
              initialOrder: route.search.order ?? null,
              initialQuery: route.search.q ?? null,
              locale,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspaceBlogs": {
        return wrap(
          BlogsPage(h, {
            key: `blogs-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceBlogChannel": {
        const channelProps = {
          channelId: route.params.channelId,
          locale,
          workspaceId: wsId,
        };

        return wrap(
          BlogChannelPage(h, {
            key: `blog-${route.params.channelId}`,
            props: channelProps,
          }),
          {
            title: BlogChannelTitle(h, {
              key: `blog-title-${route.params.channelId}`,
              props: channelProps,
            }),
          },
        );
      }

      case "WorkspaceBlogNewArticle": {
        return wrap(
          ArticleEditorPage(h, {
            key: `article-new-${route.params.channelId}`,
            props: {
              articleId: null,
              channelId: route.params.channelId,
              locale,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspaceBlogArticle": {
        return wrap(
          ArticleEditorPage(h, {
            key: `article-${route.params.articleId}`,
            props: {
              articleId: route.params.articleId,
              channelId: route.params.channelId,
              locale,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspaceInbox":
      case "WorkspaceInboxThread":
      case "WorkspaceInboxReview":
      case "WorkspaceInboxMessage": {
        const activeKind =
          route._tag === "WorkspaceInboxThread"
            ? ("comment" as const)
            : route._tag === "WorkspaceInboxReview"
              ? ("review" as const)
              : route._tag === "WorkspaceInboxMessage"
                ? ("message" as const)
                : ("none" as const);

        const activeId =
          route._tag === "WorkspaceInboxThread" || route._tag === "WorkspaceInboxReview"
            ? route.params.threadId
            : route._tag === "WorkspaceInboxMessage"
              ? route.params.conversationId
              : null;

        const inboxProps = {
          activeId,
          activeKind,
          channel: route.search.channel ?? null,
          locale,
          status: route.search.status ?? null,
          view: route.search.view ?? null,
          workspaceId: wsId,
        };

        return wrap(InboxPage(h, { key: `inbox-${wsId}`, props: inboxProps }), {
          contextList: (surface, menu) =>
            InboxList(h, {
              key: `inbox-list-${surface}-${wsId}`,
              onEmit: (event) =>
                event._tag === "Followed" ? WorkspaceMsg.ClosedMobileMenu() : undefined,
              props: {
                ...inboxProps,
                sidebarCollapsed: surface === "sidebar" && model.sidebarCollapsed,
                surface,
              },
              slots: { menu },
            }),
        });
      }

      case "WorkspaceAnalytics": {
        return wrap(
          AnalyticsPage(h, {
            key: `analytics-${wsId}`,
            props: { locale, userId: user.id, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceAds": {
        return wrap(
          AdsPage(h, {
            key: `ads-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceAgent":
      case "WorkspaceAgentChat": {
        const chatId = route._tag === "WorkspaceAgentChat" ? route.params.chatId : null;

        return wrap(
          AgentPage(h, {
            key: `agent-${wsId}`,
            props: { chatId, locale, userId: user.id, workspaceId: wsId },
          }),
          {
            contextList: (surface, menu) =>
              AgentChatList(h, {
                key: `agent-chats-${surface}-${wsId}`,
                onEmit: (event) =>
                  event._tag === "Followed" ? WorkspaceMsg.ClosedMobileMenu() : undefined,
                props: {
                  chatId,
                  locale,
                  sidebarCollapsed: surface === "sidebar" && model.sidebarCollapsed,
                  surface,
                  userId: user.id,
                  workspaceId: wsId,
                },
                slots: { menu },
              }),
          },
        );
      }

      case "WorkspaceEditor": {
        return wrap(
          StudioEditorPage(h, {
            key: `studio-${wsId}`,
            props: { locale, origin, userId: user.id, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceBilling": {
        return wrap(
          BillingPage(h, {
            key: `billing-${wsId}`,
            props: { locale, origin, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettings": {
        return wrap(
          GeneralSettingsPage(h, {
            key: `settings-general-${wsId}`,
            props: { locale, workspaceId: wsId, workspaceName },
          }),
        );
      }

      case "WorkspaceSettingsMembers":
      case "WorkspaceSettingsInvitations": {
        return wrap(
          MembersSettingsPage(h, {
            key: `settings-members-${wsId}`,
            props: {
              currentUserId: user.id,
              locale,
              origin,
              permissions,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspaceSettingsAuditLog": {
        return wrap(
          AuditLogSettingsPage(h, {
            key: `settings-audit-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsShortLinks": {
        return wrap(
          ShortLinksSettingsPage(h, {
            key: `settings-short-links-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsWebhooks": {
        return wrap(
          WebhooksSettingsPage(h, {
            key: `settings-webhooks-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsTags": {
        return wrap(
          TagsSettingsPage(h, {
            key: `settings-tags-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsSecurity": {
        return wrap(
          SecuritySettingsPage(h, {
            key: `settings-ws-security-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsSignatures": {
        return wrap(
          SignaturesSettingsPage(h, {
            key: `settings-signatures-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsChannelSets": {
        return wrap(
          ChannelSetsSettingsPage(h, {
            key: `settings-channel-sets-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsMessages": {
        return wrap(
          MessagesSettingsPage(h, {
            key: `settings-messages-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsAssistant": {
        return wrap(
          AssistantSettingsPage(h, {
            key: `settings-assistant-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsQueues": {
        return wrap(
          QueuesSettingsPage(h, {
            key: `settings-queues-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsRecycling": {
        return wrap(
          RecyclingSettingsPage(h, {
            key: `settings-recycling-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsFollowUps": {
        return wrap(
          FollowUpsSettingsPage(h, {
            key: `settings-follow-ups-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsCommentRules": {
        return wrap(
          CommentRulesSettingsPage(h, {
            key: `settings-comment-rules-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsFeeds": {
        return wrap(
          FeedsSettingsPage(h, {
            key: `settings-feeds-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsApiKeys": {
        return wrap(
          ApiKeysSettingsPage(h, {
            key: `settings-api-keys-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsPartner": {
        return wrap(
          PartnerSettingsPage(h, {
            key: `settings-partner-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      default: {
        return wrap(
          WorkspaceHomePage(h, {
            key: `home-fallback-${wsId}`,
            props: {
              canAskAgent,
              canCreate,
              locale,
              origin,
              workspaceId: wsId,
              workspaceName: homeWorkspaceName,
            },
          }),
        );
      }
    }
  },
});

/**
 * Keyed `Component.provide` boundary per `workspaceId`.
 *
 * Switching workspaces rebuilds `workspaceDomainLayer(workspaceId)` cleanly —
 * fresh `CommandHeaders` (`peal-workspace`), fresh `Held` receipts, and an
 * isolated `Query.Cache` — so another workspace's cached queries never flash.
 */
export const WorkspaceBoundary = Component.provide(WorkspaceArea, {
  key: (props) => props.workspaceId,
  layer: (wsId) => workspaceDomainLayer(wsId),
});

// ---------------------------------------------------------------------------
// Root App
// ---------------------------------------------------------------------------

const AppMsg = UiSchema.TaggedEnum({
  CanonicalizedRoute: { route: AppRoute },
  ClickedRetrySession: {},
  ClickedSignOut: {},
  Navigated: {
    action: Schema.Literals(["initial", "push", "replace", "pop"]),
    index: Schema.Finite,
    route: AppRoute,
  },
  SeededHistoryIndex: { index: Schema.Finite },
});

// The session could not be read: the page says so, and Try again reads it again.
const sessionFailedPage = (
  h: Html.H<typeof AppMsg.Type>,
  options: { readonly locale: "en" | "fr"; readonly path: string; readonly tr: Translator },
) =>
  signedOutFrame(
    h,
    { locale: options.locale, path: options.path, title: options.tr.t("Metadata.title") },
    h.div.class("flex flex-col gap-6").children(
      uiAlert(h, {
        description: options.tr.t("Refusals.unknown"),
        variant: "destructive",
      }),
      uiButton(h, {
        className: "w-full",
        onPress: AppMsg.ClickedRetrySession(),
        size: "xl",
        variant: "secondary",
      }).children(options.tr.t("ChannelsPage.retry")),
    ),
  );

const retrySessionCmd = Command.make("App/RetrySession", {}, () =>
  CurrentSessionQuery.invalidate({}),
);

const otherTabsSessionStream = Stream.callback<typeof AppMsg.Type>(() =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof globalThis.window === "undefined") {
        return () => {};
      }

      const stop = mountOtherTabsSync({
        signedIn: fetchSignedInUserId,
        tab: browserTabSide(globalThis.window.location),
        target: globalThis.window,
      });

      return () => {
        stop();
        resetTabPerson();
      };
    }),
    (stop) => Effect.sync(stop),
  ),
);

const syncTabPersonStream = (userId: string | null, sessionKnown: boolean) =>
  Stream.callback<typeof AppMsg.Type>(() =>
    Effect.sync(() => {
      if (typeof globalThis.window === "undefined" || !sessionKnown) {
        return;
      }

      const shown = tabPerson();

      if (userId !== null) {
        if (Option.isSome(shown) && shown.value !== userId) {
          reconcileTabSession(browserTabSide(globalThis.window.location), Option.some(userId));

          return;
        }

        if (Option.isNone(shown)) {
          showPerson(userId);
          Option.map(tabStorage(), takeSignIn);
          tellOtherTabs({ kind: "signedIn", userId });
        }

        return;
      }

      if (Option.isSome(shown) && !isLeaving()) {
        reconcileTabSession(browserTabSide(globalThis.window.location), Option.none());
      }
    }),
  );

export const providerReturnTargetOf = (
  route: AppRouteValue,
  urlLocale: Locale,
  user: SessionUser | null,
): AppRouteValue | null => {
  if (
    route._tag !== "Login" ||
    user === null ||
    !cameFromProvider(route.search.from) ||
    route.search.error !== undefined
  ) {
    return null;
  }

  const safeNext = Option.getOrElse(nextPathOf(route.search.next), () => "/");
  const { href, locale: targetLocale } = landingOf(safeNext, user.language);
  const resolved = AppRoute.resolve(href);
  const parsedRoute = Option.isSome(resolved) ? resolved.value.route : AppRoute.Home();
  const baseRoute =
    parsedRoute._tag === "Login" || parsedRoute._tag === "Signup" ? AppRoute.Home() : parsedRoute;
  const targetRoute =
    baseRoute._tag === "Home" && user.activeWorkspaceId !== null
      ? AppRoute.WorkspaceHome({ params: { workspaceId: user.activeWorkspaceId } })
      : baseRoute;

  return localizedRouteOf(
    targetRoute,
    Option.getOrElse(targetLocale, () => urlLocale),
  );
};

export const signupTwoStepLoginTargetOf = (
  route: AppRouteValue,
  locale: Locale,
): AppRouteValue | null => {
  if (
    route._tag !== "Signup" ||
    !cameFromProvider(route.search.from) ||
    route.search.error !== "two_step_password"
  ) {
    return null;
  }

  const inviteId = invitationOf(route.search.invitation);
  const next = route.search.next ?? (inviteId !== null ? signUpLanding(inviteId) : undefined);

  return localizedRouteOf(
    AppRoute.Login({
      search: {
        error: "two_step_password",
        from: "provider",
        ...(next === undefined ? {} : { next }),
      },
    }),
    locale,
  );
};

export const workspaceIdOf = (route: typeof AppRoute.Type): string | null =>
  "params" in route &&
  typeof route.params === "object" &&
  route.params !== null &&
  "workspaceId" in route.params &&
  typeof route.params.workspaceId === "string"
    ? route.params.workspaceId
    : null;

export const App = Html.component({
  message: AppMsg,
  model: Schema.Struct({
    route: AppRoute,
    /** The settings dialog: the page under it, its history entry, the personal page shown. */
    settingsDialog: SettingsDialogStateSchema,
  }),
  name: "PealApp",
  props: Schema.Struct({
    route: AppRoute,
  }),
  queries: {
    session: {
      args: () => ({}),
      query: CurrentSessionQuery,
    },
  },
}).make({
  head: ({ model, queries }) => {
    const user = Option.match(AsyncResult.value(queries.session), {
      onNone: () => null,
      onSome: (s) => s.user,
    });

    const { locale: urlLocale } = unwrapLocaleRoute(model.route);
    const locale = effectiveLocale(urlLocale, user);
    const tr = createTranslator(locale);

    return [
      HtmlHead.lang(locale),
      Head.title(tr.t("Metadata.title")),
      HtmlHead.meta({
        content: tr.t("Metadata.description"),
        name: "description",
      }),
    ];
  },
  init: ($) => ({
    route: $.props.route,
    settingsDialog: settingsDialogOf(unwrapLocaleRoute($.props.route).route),
  }),
  subscriptions: ({ model, queries }) => {
    const sessionOption = AsyncResult.value(queries.session);
    const sessionKnown = Option.isSome(sessionOption);
    const user = Option.match(sessionOption, {
      onNone: () => null,
      onSome: (s) => s.user,
    });
    const { locale: urlLocale, route } = unwrapLocaleRoute(model.route);
    const locale = effectiveLocale(urlLocale, user);
    const wsId = workspaceIdOf(route);

    const providerReturnTarget = providerReturnTargetOf(route, urlLocale, user);
    const signupTwoStepTarget = signupTwoStepLoginTargetOf(route, locale);
    const canonicalTarget =
      providerReturnTarget ??
      signupTwoStepTarget ??
      (route._tag === "Home" && user !== null && user.activeWorkspaceId !== null
        ? localizedRouteOf(
            AppRoute.WorkspaceHome({ params: { workspaceId: user.activeWorkspaceId } }),
            locale,
          )
        : user !== null && wsId !== null && urlLocale !== locale
          ? localizedRouteOf(route, locale)
          : null);

    return [
      Router.subscription(AppRoute, model.route, (next, location) =>
        AppMsg.Navigated({ action: location.action, index: location.index, route: next }),
      ),
      // The history entry the app starts on, which a reload keeps, so Forward
      // into the settings dialog's entry finds the page under it.
      Subscription.make("history-entry", "first", () =>
        Stream.fromEffect(
          Effect.map(Router.Router, (router) =>
            AppMsg.SeededHistoryIndex({ index: router.location().index }),
          ),
        ),
      ),
      Subscription.make("other-tabs-session", "global", () => otherTabsSessionStream),
      Subscription.make(
        "tab-person-sync",
        sessionKnown ? (user?.id ?? "signed-out") : "loading",
        () => syncTabPersonStream(user?.id ?? null, sessionKnown),
      ),
      canonicalTarget !== null &&
        Subscription.make("app-canonical-route", AppRoute.print(canonicalTarget), () =>
          Stream.succeed(AppMsg.CanonicalizedRoute({ route: canonicalTarget })),
        ),
      route._tag === "Home" &&
        user !== null &&
        user.activeWorkspaceId === null &&
        Subscription.make("home-workspace-lookup", `${user.id}:${locale}`, () =>
          Stream.fromEffect(homeOfEffect(null)).pipe(
            Stream.flatMap(
              Option.match({
                onNone: () => Stream.empty,
                onSome: (workspaceId) =>
                  Stream.succeed(
                    AppMsg.CanonicalizedRoute({
                      route: localizedRouteOf(
                        AppRoute.WorkspaceHome({ params: { workspaceId } }),
                        locale,
                      ),
                    }),
                  ),
              }),
            ),
          ),
        ),
    ];
  },
  update: {
    CanonicalizedRoute: ($, { route }) =>
      $.run(Router.replace(AppRoute, route).pipe(Command.asNoop)),
    ClickedRetrySession: ($) => $.run(retrySessionCmd.make().pipe(Command.asNoop)),
    ClickedSignOut: ($) =>
      $.run(SignOutCommand.make({ redirectTo: "/login" }).pipe(Command.asNoop)),
    // Opening, closing or switching the settings dialog leaves the page
    // under it as it was: no page transition then.
    Navigated: ($, { action, index, route }) => {
      const from = unwrapLocaleRoute($.model.route).route;
      const to = unwrapLocaleRoute(route).route;
      const settingsDialog = settingsDialogAfter($.model.settingsDialog, from, to, {
        action,
        index,
      });
      const next = $.evolve({ route, settingsDialog });

      return settingsDialogOnly($.model.settingsDialog, settingsDialog, from, to)
        ? next
        : next.viewTransition(["nav"]);
    },
    SeededHistoryIndex: ($, { index }) =>
      $.evolve({ settingsDialog: settingsDialogSeeded($.model.settingsDialog, index) }),
  },
  view: (h, model) => {
    const { locale: urlLocale, route } = unwrapLocaleRoute(model.route);

    const sessionOption = AsyncResult.value(h.queries.session);
    const sessionFailed = AsyncResult.isFailure(h.queries.session) && Option.isNone(sessionOption);

    const sessionState = Option.getOrElse(sessionOption, () => ({
      hasPassword: false,
      measurement: null,
      origin: "https://app.peal.social",
      supportWebsiteId: null,
      user: null,
    }));

    const { measurement, origin, supportWebsiteId, user } = sessionState;
    const locale = effectiveLocale(urlLocale, user);
    const tr = createTranslator(locale);
    const wsId = workspaceIdOf(route);

    const renderRoute = () => {
      switch (route._tag) {
        // Auth pages
        case "Login": {
          return LoginPage(h, {
            key: "login",
            props: {
              from: route.search.from ?? null,
              initialError: route.search.error ?? null,
              locale,
              next: route.search.next ?? null,
            },
          });
        }

        case "Signup": {
          const twoStepTarget = signupTwoStepLoginTargetOf(route, locale);

          if (twoStepTarget !== null) {
            const loginRoute = unwrapLocaleRoute(twoStepTarget).route;

            if (loginRoute._tag === "Login") {
              return LoginPage(h, {
                key: "login",
                props: {
                  from: loginRoute.search.from ?? null,
                  initialError: loginRoute.search.error ?? null,
                  locale,
                  next: loginRoute.search.next ?? null,
                },
              });
            }
          }

          return SignupPage(h, {
            key: "signup",
            props: {
              from: route.search.from ?? null,
              initialEmail: route.search.email ?? null,
              initialError: route.search.error ?? null,
              invitation: route.search.invitation ?? null,
              locale,
              next: route.search.next ?? null,
            },
          });
        }

        case "ConfirmEmail":
        case "VerifyEmail": {
          return ConfirmEmailPage(h, {
            key: "confirm-email",
            props: {
              email: route.search.email ?? null,
              locale,
              next: route.search.next ?? null,
              routeTag: route._tag,
              token: route.search.token === undefined ? null : Redacted.make(route.search.token),
            },
          });
        }

        case "ForgotPassword": {
          return ForgotPasswordPage(h, {
            key: "forgot-password",
            props: { locale },
          });
        }

        case "ResetPassword": {
          return ResetPasswordPage(h, {
            key: "reset-password",
            props: {
              locale,
              token: route.search.token === undefined ? null : Redacted.make(route.search.token),
            },
          });
        }

        case "Invitation": {
          return InvitationPage(h, {
            key: `invite-${route.params.id}`,
            props: {
              id: route.params.id,
              locale,
              signedIn: user !== null,
            },
          });
        }

        // Contract & legal
        case "CancelContract": {
          return renderContractPage(h, {
            kind: "cancel",
            locale,
            token: null,
          });
        }

        case "WithdrawContract": {
          return renderContractPage(h, {
            kind: "withdraw",
            locale,
            token: null,
          });
        }

        case "ContractRequest": {
          return renderContractPage(h, {
            kind: "request",
            locale,
            token: route.search.token ?? null,
          });
        }

        case "DataDeletion": {
          return renderDataDeletionPage(h, {
            code: route.params.code,
            locale,
          });
        }

        // OAuth & Device
        case "Device": {
          return DevicePage(h, {
            key: "device",
            props: {
              initialCode: route.search.user_code ?? null,
              locale,
            },
          });
        }

        case "OAuthWorkspace": {
          return OAuthWorkspacePage(h, {
            key: "oauth-workspace",
            props: { locale, signedIn: user !== null },
          });
        }

        case "OAuthConsent": {
          return OAuthConsentPage(h, {
            key: "oauth-consent",
            props: {
              activeWorkspaceId: user?.activeWorkspaceId ?? null,
              clientId: route.search.client_id ?? "",
              locale,
              rawScope: route.search.scope ?? "",
              signedIn: user !== null,
            },
          });
        }

        // Connect callbacks & hosted link & public review
        case "ConnectLink": {
          return ConnectLinkPage(h, {
            key: `connect-link-${route.search.token === undefined ? "hash" : "query"}`,
            props: {
              locale,
              token: route.search.token === undefined ? null : Redacted.make(route.search.token),
            },
          });
        }

        case "ConnectWordpressCallback": {
          return PlatformConnectCallbackPage(h, {
            key: `connect-callback-wordpress-${route.search.state ?? "none"}`,
            props: {
              code: route.search.code ?? null,
              error: route.search.error ?? null,
              iss: null,
              locale,
              platform: "wordpressCom",
              state: route.search.state ?? null,
            },
          });
        }

        case "ConnectAdsCallback": {
          return AdsConnectCallbackPage(h, {
            key: `connect-ads-callback-${route.params.network}-${route.search.state ?? "none"}`,
            props: {
              code: route.search.code ?? null,
              error: route.search.error ?? null,
              locale,
              network: route.params.network,
              state: route.search.state ?? null,
            },
          });
        }

        case "ConnectPlatformCallback": {
          return PlatformConnectCallbackPage(h, {
            key: `connect-callback-${route.params.platform}-${route.search.state ?? "none"}`,
            props: {
              code: route.search.code ?? null,
              error: route.search.error ?? null,
              iss: route.search.iss ?? null,
              locale,
              platform: route.params.platform,
              state: route.search.state ?? null,
            },
          });
        }

        case "Review": {
          return ReviewPage(h, {
            key: "review",
            props: { initialLinkId: null, locale },
          });
        }

        // Staff Console
        case "AdminSystem": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: { _tag: "System" },
            user,
          });
        }

        case "AdminWorkspaces":
        case "AdminWorkspaceDetail": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: {
              _tag: "Workspaces",
              after:
                route._tag === "AdminWorkspaceDetail" ? afterOf(route.search.after) : undefined,
              workspaceId: route._tag === "AdminWorkspaceDetail" ? route.params.workspaceId : null,
            },
            user,
          });
        }

        case "AdminUsers":
        case "AdminUserDetail": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: {
              _tag: "Users",
              after: route._tag === "AdminUsers" ? afterOf(route.search.after) : undefined,
              query: route._tag === "AdminUsers" ? (queryOf(route.search.q) ?? "") : "",
              userId: route._tag === "AdminUserDetail" ? route.params.userId : null,
            },
            user,
          });
        }

        case "AdminShortLinks": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: { _tag: "ShortLinks", code: route.search.code ?? null },
            user,
          });
        }

        case "AdminBillingAccounts": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: {
              _tag: "BillingAccounts",
              customerId: queryOf(route.search.customerId) ?? null,
            },
            user,
          });
        }

        case "AdminContractRequests": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: { _tag: "ContractRequests" },
            user,
          });
        }

        case "AdminAudit": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: {
              _tag: "Audit",
              after: afterOf(route.search.after),
              staffId: queryOf(route.search.staffId),
              targetId: queryOf(route.search.targetId),
            },
            user,
          });
        }

        case "AdminRateLimits": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: { _tag: "RateLimits" },
            user,
          });
        }

        case "AdminLegal": {
          return renderStaffConsole(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            section: { _tag: "Legal", after: afterOf(route.search.after) },
            user,
          });
        }

        case "AdminNotFound":
        case "NotFound": {
          return notFoundPage(h, { locale, path: "/", tr });
        }

        // Root & setup
        case "Home":
        case "CreateWorkspace": {
          if (sessionFailed) {
            return sessionFailedPage(h, {
              locale,
              path: route._tag === "CreateWorkspace" ? "/create" : "/",
              tr,
            });
          }

          if (user === null) {
            return LoginPage(h, {
              key: "login-root",
              props: { initialError: null, locale, next: null },
            });
          }

          if (route._tag === "Home" && user.activeWorkspaceId !== null) {
            return WorkspaceBoundary(h, {
              key: `workspace-${user.activeWorkspaceId}`,
              props: {
                locale,
                measurement: measurement ?? null,
                origin,
                route,
                settingsDialog: settingsDialogPropsOf(model.settingsDialog),
                supportWebsiteId: supportWebsiteId ?? null,
                user,
                workspaceId: user.activeWorkspaceId,
              },
            });
          }

          const firstWord = user.name.trim().split(/\s+/u)[0] ?? "";

          const defaultName =
            route._tag === "Home" && firstWord !== ""
              ? tr.t("AppPage.defaultName", {
                  elided: /^[aeiouyhàâäéèêëîïôöùûüœæ]/iu.test(firstWord) ? "yes" : "no",
                  name: firstWord,
                })
              : "";

          return setupFrame(
            h,
            {
              backHref: user.activeWorkspaceId === null ? null : `/${user.activeWorkspaceId}`,
              locale,
              onSignOut: AppMsg.ClickedSignOut(),
              tr,
              user,
            },
            CreateWorkspaceComponent(h, {
              key: `create-ws-${route._tag}`,
              props: { autoOpen: route._tag === "Home", defaultName, locale },
            }),
          );
        }

        case "SetupChannels": {
          if (user === null) {
            return LoginPage(h, {
              key: "login-setup",
              props: { initialError: null, locale, next: null },
            });
          }

          return renderSetupChannelsPage(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            user,
            workspaceId: route.params.workspaceId,
          });
        }

        default: {
          if (sessionFailed) {
            return sessionFailedPage(h, { locale, path: AppRoute.print(route), tr });
          }

          if (user === null || wsId === null) {
            const returnTo = AppRoute.print(route);
            const loginHref = localizePath(`/login?next=${encodeURIComponent(returnTo)}`, locale);

            return signedOutFrame(
              h,
              { locale, path: returnTo, title: tr.t("SignInPage.title") },
              signedOutSignIn(h, { href: loginHref, text: tr.t("OAuth.signedOut"), tr }),
            );
          }

          return WorkspaceBoundary(h, {
            key: `workspace-${wsId}`,
            props: {
              locale,
              measurement: measurement ?? null,
              origin,
              route,
              settingsDialog: settingsDialogPropsOf(model.settingsDialog),
              supportWebsiteId: supportWebsiteId ?? null,
              user,
              workspaceId: wsId,
            },
          });
        }
      }
    };

    return withTooltips(
      h,
      withToasts(h, h.div.class("contents").children(renderRoute()), {
        closeLabel: tr.t("Toasts.close"),
        regionLabel: tr.t("Toasts.region"),
      }),
    );
  },
});
