import { Effect, Option, Queue, Redacted, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Component, Head, Router, Subscription, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { uiCommand, uiDialog } from "peal-ui/effect/overlays";
import { uiAlert, uiButton, uiKbdSequence, uiLinkButton } from "peal-ui/effect/primitives";
import { withToasts } from "peal-ui/effect/toast";
import { getThemePreference, setThemePreference, subscribeTheme } from "peal-ui/lib/theme";
import type { ThemePreference } from "peal-ui/lib/theme";
import { AccessUI, NotificationsUI, workspaceDomainLayer } from "#api/domain-ui.ts";
import {
  CurrentSessionQuery,
  effectiveLocale,
  fetchSignedInUserId,
  SessionUserSchema,
  SignOutCommand,
} from "#app-context.ts";
import { browserTabSide, mountOtherTabsSync, reconcileTabSession } from "#auth/other-tabs.ts";
import { tellOtherTabs } from "#auth/session-news.ts";
import { isLeaving, resetTabPerson, showPerson, tabPerson } from "#auth/tab-person.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AdsPage } from "#pages/ads.ts";
import { AgentPage } from "#pages/agent.ts";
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
import { ArticleEditorPage, BlogChannelPage, BlogsPage } from "#pages/blogs.ts";
import { ChannelsPage, NewChannelPage } from "#pages/channels.ts";
import { AdsConnectCallbackPage, PlatformConnectCallbackPage } from "#pages/connect-callback.ts";
import { PlatformsPage, WorkspaceHomePage } from "#pages/home.ts";
import { InboxPage } from "#pages/inbox.ts";
import { MediaPage } from "#pages/media.ts";
import { PostComposerPage, PostDetailPage, PostImportPage, PostsPage } from "#pages/posts.ts";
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
  AgentSettingsPage,
  ApiKeysSettingsPage,
  AssistantSettingsPage,
  ChannelSetsSettingsPage,
  CommentRulesSettingsPage,
  FeedsSettingsPage,
  FollowUpsSettingsPage,
  MessagesSettingsPage,
  PartnerSettingsPage,
  QueuesSettingsPage,
  RecyclingSettingsPage,
  SecuritySettingsPage,
  SignaturesSettingsPage,
} from "#pages/settings-more.ts";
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
import { plainFrame, setupFrame, workspaceFrame } from "#pages/shell.ts";
import { renderStaffConsole } from "#pages/staff.ts";
import { AppRoute, localizedRouteOf, localizePath, unwrapLocaleRoute } from "#routes.ts";
import { onTwoStepRefusal } from "#two-step/refusals.ts";
import { permissionsFor } from "#workspaces/permissions.ts";

// ---------------------------------------------------------------------------
// Workspace-Scoped Area (isolated CommandHeaders + Query.Cache per workspace)
// ---------------------------------------------------------------------------

const ThemePrefSchema = Schema.Literals(["system", "light", "dark"]);

const WorkspaceMsg = UiSchema.TaggedEnum({
  ChangedCommandQuery: { query: Schema.String },
  ChangedTheme: { preference: ThemePrefSchema },
  ClickedSignOut: {},
  ClosedAgentPanel: {},
  ClosedCommandMenu: {},
  ClosedShortcuts: {},
  DismissedTwoStepBanner: {},
  OpenedCommandMenu: {},
  OpenedShortcuts: {},
  RanCommandItem: { value: Schema.String },
  SyncedTheme: { preference: ThemePrefSchema },
  ToggledAgentPanel: {},
  ToggledMobileMenu: {},
  TwoStepRequired: {},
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

const NavigateHrefCmd = Command.make(
  "WorkspaceNavigateHref",
  { args: { href: Schema.String } },
  ({ href }) =>
    Effect.sync(() => {
      if (typeof globalThis.window !== "undefined") {
        globalThis.window.location.assign(href);
      }

      return Component.noop;
    }),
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

const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tag = target.tagName;

  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

const workspaceShortcutStream = (workspaceId: string, locale: "en" | "fr") =>
  Stream.callback<typeof WorkspaceMsg.Type>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        if (typeof globalThis.window === "undefined") {
          return () => {};
        }

        let chordTimer: ReturnType<typeof setTimeout> | undefined;
        let awaitingGo = false;

        const clearChord = () => {
          awaitingGo = false;

          if (chordTimer !== undefined) {
            clearTimeout(chordTimer);
            chordTimer = undefined;
          }
        };

        const goMap: Readonly<Record<string, string>> = {
          a: `/${workspaceId}/analytics`,
          c: `/${workspaceId}/channels`,
          h: `/${workspaceId}`,
          i: `/${workspaceId}/inbox`,
          m: `/${workspaceId}/media`,
          p: `/${workspaceId}/posts`,
          s: `/${workspaceId}/settings`,
        };

        const onKeyDown = (event: KeyboardEvent) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
            event.preventDefault();
            clearChord();
            Queue.offerUnsafe(queue, WorkspaceMsg.OpenedCommandMenu());

            return;
          }

          if (event.metaKey || event.ctrlKey || event.altKey || isEditableElement(event.target)) {
            return;
          }

          const key = event.key.toLowerCase();

          if (event.key === "?") {
            event.preventDefault();
            clearChord();
            Queue.offerUnsafe(queue, WorkspaceMsg.OpenedShortcuts());

            return;
          }

          if (awaitingGo) {
            clearChord();
            const targetPath = goMap[key];

            if (targetPath !== undefined) {
              event.preventDefault();
              globalThis.window.location.assign(localizePath(targetPath, locale));
            }

            return;
          }

          if (key === "g") {
            awaitingGo = true;
            chordTimer = setTimeout(() => {
              awaitingGo = false;
              chordTimer = undefined;
            }, 900);
          }
        };

        globalThis.window.addEventListener("keydown", onKeyDown);

        return () => {
          clearChord();
          globalThis.window.removeEventListener("keydown", onKeyDown);
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  );

const WorkspaceArea = Html.component({
  message: WorkspaceMsg,
  model: Schema.Struct({
    agentPanelOpen: Schema.Boolean,
    commandOpen: Schema.Boolean,
    commandQuery: Schema.String,
    mobileMenuOpen: Schema.Boolean,
    shortcutsOpen: Schema.Boolean,
    theme: ThemePrefSchema,
    twoStepRequired: Schema.Boolean,
  }),
  name: "WorkspaceArea",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    origin: Schema.String,
    route: AppRoute,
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
}).make({
  init: () => ({
    agentPanelOpen: false,
    commandOpen: false,
    commandQuery: "",
    mobileMenuOpen: false,
    shortcutsOpen: false,
    theme: "system" as const,
    twoStepRequired: false,
  }),
  subscriptions: ({ props }) => [
    Subscription.make("two-step-refusal", props.workspaceId, () =>
      twoStepRefusalStream.pipe(Stream.as(WorkspaceMsg.TwoStepRequired())),
    ),
    Subscription.make("workspace-theme", "global", () =>
      workspaceThemeStream.pipe(
        Stream.map((preference) => WorkspaceMsg.SyncedTheme({ preference })),
      ),
    ),
    Subscription.make("workspace-shortcuts", `${props.workspaceId}:${props.locale}`, () =>
      workspaceShortcutStream(props.workspaceId, props.locale),
    ),
  ],
  update: {
    ChangedCommandQuery: ($, { query }) => $.evolve({ commandQuery: query }),
    ChangedTheme: ($, { preference }) =>
      $.evolve({ theme: preference }).run(ApplyWorkspaceThemeCmd.make({ preference })),
    ClickedSignOut: ($) =>
      $.run(SignOutCommand.make({ redirectTo: "/login" }).pipe(Command.asNoop)),
    ClosedAgentPanel: ($) => $.evolve({ agentPanelOpen: false }),
    ClosedCommandMenu: ($) => $.evolve({ commandOpen: false, commandQuery: "" }),
    ClosedShortcuts: ($) => $.evolve({ shortcutsOpen: false }),
    DismissedTwoStepBanner: ($) => $.evolve({ twoStepRequired: false }),
    OpenedCommandMenu: ($) =>
      $.evolve({ commandOpen: true, commandQuery: "", shortcutsOpen: false }),
    OpenedShortcuts: ($) => $.evolve({ commandOpen: false, shortcutsOpen: true }),
    RanCommandItem: ($, { value }) => {
      if (value === "theme:system" || value === "theme:light" || value === "theme:dark") {
        const preference: ThemePreference =
          value === "theme:dark" ? "dark" : value === "theme:light" ? "light" : "system";

        return $.evolve({ commandOpen: false, commandQuery: "", theme: preference }).run(
          ApplyWorkspaceThemeCmd.make({ preference }),
        );
      }

      if (value === "action:shortcuts") {
        return $.evolve({ commandOpen: false, commandQuery: "", shortcutsOpen: true });
      }

      if (value.startsWith("nav:")) {
        const href = localizePath(value.slice(4), $.props.locale);

        return $.evolve({ commandOpen: false, commandQuery: "" }).run(
          NavigateHrefCmd.make({ href }),
        );
      }

      return $.evolve({ commandOpen: false, commandQuery: "" });
    },
    SyncedTheme: ($, { preference }) => $.evolve({ theme: preference }),
    ToggledAgentPanel: ($) => $.evolve({ agentPanelOpen: (open) => !open }),
    ToggledMobileMenu: ($) => $.evolve({ mobileMenuOpen: (open) => !open }),
    TwoStepRequired: ($) => $.evolve({ twoStepRequired: true }),
  },
  view: (h, model) => {
    const { locale, origin, route, user, workspaceId: wsId } = h.props;
    const tr = createTranslator(locale);
    const pathname = route._tag === "Home" ? `/${wsId}` : AppRoute.print(route);

    const role = Option.flatMap(AsyncResult.value(h.queries.members), (snapshot) =>
      Option.flatMap(snapshot.state, (s) => Option.fromUndefinedOr(s.members[user.id])),
    );

    const permissions = Option.match(role, {
      onNone: () => [],
      onSome: (memberRole) => permissionsFor(memberRole, user.impersonatedBy !== null),
    });

    const workspaceName = Option.match(AsyncResult.value(h.queries.workspaces), {
      onNone: () => wsId,
      onSome: (list) => list.workspaces.find((w) => w.workspaceId === wsId)?.name ?? wsId,
    });

    const unreadNotifications = Option.match(AsyncResult.value(h.queries.unread), {
      onNone: () => 0,
      onSome: (u) => u.count,
    });

    const twoStepBanner = model.twoStepRequired
      ? h.div.class("border-b border-border bg-muted/40 px-4 py-2").children(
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

    const commandItems = [
      {
        group: "Navigation",
        id: `nav:/${wsId}`,
        label: tr.t("WorkspaceShell.pages.home"),
        shortcut: ["G", "H"],
      },
      {
        group: "Navigation",
        id: `nav:/${wsId}/posts/new`,
        label: tr.t("WorkspaceShell.pages.newPost"),
      },
      {
        group: "Navigation",
        id: `nav:/${wsId}/posts`,
        label: tr.t("WorkspaceShell.pages.posts"),
        shortcut: ["G", "P"],
      },
      {
        group: "Navigation",
        id: `nav:/${wsId}/channels`,
        label: tr.t("WorkspaceShell.pages.channels"),
        shortcut: ["G", "C"],
      },
      {
        group: "Navigation",
        id: `nav:/${wsId}/inbox`,
        label: tr.t("WorkspaceShell.pages.inbox"),
        shortcut: ["G", "I"],
      },
      {
        group: "Navigation",
        id: `nav:/${wsId}/analytics`,
        label: tr.t("WorkspaceShell.pages.analytics"),
        shortcut: ["G", "A"],
      },
      {
        group: "Navigation",
        id: `nav:/${wsId}/media`,
        label: tr.t("WorkspaceShell.pages.media"),
        shortcut: ["G", "M"],
      },
      {
        group: "Navigation",
        id: `nav:/${wsId}/settings`,
        label: tr.t("WorkspaceShell.sections.settings"),
        shortcut: ["G", "S"],
      },
      {
        group: "Appearance",
        id: "theme:system",
        keywords: "theme auto os",
        label: "Theme: System",
      },
      {
        group: "Appearance",
        id: "theme:light",
        keywords: "theme day",
        label: "Theme: Light",
      },
      {
        group: "Appearance",
        id: "theme:dark",
        keywords: "theme night",
        label: "Theme: Dark",
      },
      {
        group: "Help",
        id: "action:shortcuts",
        keywords: "keys hotkeys",
        label: "Keyboard shortcuts",
        shortcut: ["?"],
      },
    ];

    const shortcutRows: readonly { readonly keys: readonly string[]; readonly label: string }[] = [
      { keys: ["⌘", "K"], label: tr.t("CommandMenu.trigger") },
      { keys: ["G", "H"], label: tr.t("WorkspaceShell.pages.home") },
      { keys: ["G", "P"], label: tr.t("WorkspaceShell.pages.posts") },
      { keys: ["G", "C"], label: tr.t("WorkspaceShell.pages.channels") },
      { keys: ["G", "I"], label: tr.t("WorkspaceShell.pages.inbox") },
      { keys: ["G", "A"], label: tr.t("WorkspaceShell.pages.analytics") },
      { keys: ["G", "M"], label: tr.t("WorkspaceShell.pages.media") },
      { keys: ["G", "S"], label: tr.t("WorkspaceShell.sections.settings") },
      { keys: ["?"], label: "Keyboard shortcuts" },
    ];

    const wrap = <R>(
      inner: View.Content<typeof WorkspaceMsg.Type, R>,
      actions?: View.Content<typeof WorkspaceMsg.Type, R>,
    ) =>
      h.div.class("contents").children(
        workspaceFrame(
          h,
          {
            ...(actions !== undefined ? { actions } : {}),
            agentPanelOpen: model.agentPanelOpen,
            locale,
            mobileMenuOpen: model.mobileMenuOpen,
            onChangeTheme: (preference) => WorkspaceMsg.ChangedTheme({ preference }),
            onCloseAgentPanel: WorkspaceMsg.ClosedAgentPanel(),
            onOpenCommandMenu: WorkspaceMsg.OpenedCommandMenu(),
            onOpenShortcuts: WorkspaceMsg.OpenedShortcuts(),
            onSignOut: WorkspaceMsg.ClickedSignOut(),
            onToggleAgentPanel: WorkspaceMsg.ToggledAgentPanel(),
            onToggleMobileMenu: WorkspaceMsg.ToggledMobileMenu(),
            pathname,
            permissions,
            theme: model.theme,
            tr,
            unreadNotifications,
            user,
            workspaceId: wsId,
            workspaceName,
          },
          h.div.class("flex h-full flex-col").children(twoStepBanner, inner),
        ),
        uiCommand(h, {
          items: commandItems,
          key: `workspace-command-${wsId}`,
          onClose: () => WorkspaceMsg.ClosedCommandMenu(),
          onQueryChange: (query) => WorkspaceMsg.ChangedCommandQuery({ query }),
          onSelect: (value) => WorkspaceMsg.RanCommandItem({ value }),
          open: model.commandOpen,
          placeholder: tr.t("CommandMenu.trigger"),
          query: model.commandQuery,
        }),
        uiDialog(h, {
          content: h.ul
            .class("divide-y divide-border")
            .children(
              ...shortcutRows.map((row) =>
                h.li
                  .key(row.label)
                  .class("flex items-center justify-between gap-4 py-2 text-sm")
                  .children(
                    h.span.class("text-foreground").children(row.label),
                    uiKbdSequence(h, row.keys),
                  ),
              ),
            ),
          description: "Press any chord while not typing in a field.",
          key: `workspace-shortcuts-${wsId}`,
          onClose: () => WorkspaceMsg.ClosedShortcuts(),
          open: model.shortcutsOpen,
          title: "Keyboard shortcuts",
        }),
      );

    switch (route._tag) {
      case "Home":
      case "WorkspaceHome": {
        return wrap(
          WorkspaceHomePage(h, {
            key: `home-${wsId}`,
            props: { locale, origin, workspaceId: wsId },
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
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceChannelsNew": {
        return wrap(
          NewChannelPage(h, {
            key: `channels-new-${wsId}`,
            props: { locale, platform: null, reconnectAccountId: null, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceChannelsNewPlatform": {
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

        return wrap(
          PostsPage(h, {
            key: `posts-${wsId}-${initialTab}-${initialLayout}`,
            props: {
              initialLayout,
              initialTab,
              locale,
              workspaceId: wsId,
            },
          }),
          uiLinkButton(h, {
            href: localizePath(`/${wsId}/posts/import`, locale),
            size: "sm",
            variant: "outline",
          }).children(tr.t("Posts.List.importPosts")),
        );
      }

      case "WorkspacePostsNew": {
        return wrap(
          PostComposerPage(h, {
            key: `post-new-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspacePostDetail": {
        return wrap(
          PostDetailPage(h, {
            key: `post-${route.params.postId}`,
            props: {
              locale,
              postId: route.params.postId,
              workspaceId: wsId,
            },
          }),
        );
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
            props: { locale, workspaceId: wsId },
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
        return wrap(
          BlogChannelPage(h, {
            key: `blog-${route.params.channelId}`,
            props: {
              channelId: route.params.channelId,
              locale,
              workspaceId: wsId,
            },
          }),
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

        const initialView = route._tag === "WorkspaceInbox" ? (route.search.view ?? null) : null;

        return wrap(
          InboxPage(h, {
            key: `inbox-${wsId}`,
            props: {
              activeId,
              activeKind,
              initialView,
              locale,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspaceAnalytics": {
        return wrap(
          AnalyticsPage(h, {
            key: `analytics-${wsId}`,
            props: { locale, workspaceId: wsId },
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
        return wrap(
          AgentPage(h, {
            key: `agent-${wsId}`,
            props: {
              chatId: route._tag === "WorkspaceAgentChat" ? route.params.chatId : null,
              locale,
              userId: user.id,
              workspaceId: wsId,
            },
          }),
        );
      }

      case "WorkspaceEditor": {
        return wrap(
          StudioEditorPage(h, {
            key: `studio-${wsId}`,
            props: { locale, userId: user.id, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceBilling": {
        return wrap(
          BillingPage(h, {
            key: `billing-${wsId}`,
            props: { locale, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceNotifications": {
        return wrap(
          NotificationsPage(h, {
            key: `notifications-${wsId}`,
            props: { locale, userId: user.id, workspaceId: wsId },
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
            props: { locale, workspaceId: wsId },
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

      case "WorkspaceSettingsNotifications": {
        return wrap(
          NotificationSettingsPage(h, {
            key: `settings-notif-${wsId}`,
            props: { locale, userId: user.id, workspaceId: wsId },
          }),
        );
      }

      case "WorkspaceSettingsAccount": {
        return wrap(renderAccountProfilePage(h, { locale, user }));
      }

      case "WorkspaceSettingsAccountPreferences": {
        return wrap(
          AccountPreferencesPage(h, {
            key: `settings-prefs-${wsId}`,
            props: { locale, pathname },
          }),
        );
      }

      case "WorkspaceSettingsAccountSecurity": {
        return wrap(
          AccountSecurityPage(h, {
            key: `settings-security-${wsId}`,
            props: { locale, pathname },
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

      case "WorkspaceSettingsAgent":
      case "WorkspaceSettingsAgentSkillNew":
      case "WorkspaceSettingsAgentSkill": {
        return wrap(
          AgentSettingsPage(h, {
            key: `settings-agent-${wsId}`,
            props: { locale, userId: user.id, workspaceId: wsId },
          }),
        );
      }

      default: {
        return wrap(
          WorkspaceHomePage(h, {
            key: `home-fallback-${wsId}`,
            props: { locale, origin, workspaceId: wsId },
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
  Navigated: { route: AppRoute },
});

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
          tellOtherTabs({ kind: "signedIn", userId });
        }

        return;
      }

      if (Option.isSome(shown) && !isLeaving()) {
        reconcileTabSession(browserTabSide(globalThis.window.location), Option.none());
      }
    }),
  );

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
  init: ($) => ({ route: $.props.route }),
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

    const canonicalTarget =
      route._tag === "Home" && user !== null && user.activeWorkspaceId !== null
        ? localizedRouteOf(
            AppRoute.WorkspaceHome({ params: { workspaceId: user.activeWorkspaceId } }),
            locale,
          )
        : user !== null && wsId !== null && urlLocale !== locale
          ? localizedRouteOf(route, locale)
          : null;

    return [
      Router.subscription(AppRoute, model.route, (next) => AppMsg.Navigated({ route: next })),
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
    ];
  },
  update: {
    CanonicalizedRoute: ($, { route }) =>
      $.run(Router.replace(AppRoute, route).pipe(Command.asNoop)),
    ClickedRetrySession: ($) => $.run(retrySessionCmd.make().pipe(Command.asNoop)),
    ClickedSignOut: ($) =>
      $.run(SignOutCommand.make({ redirectTo: "/login" }).pipe(Command.asNoop)),
    Navigated: ($, { route }) => $.evolve({ route }),
  },
  view: (h, model) => {
    const { locale: urlLocale, route } = unwrapLocaleRoute(model.route);

    const sessionOption = AsyncResult.value(h.queries.session);
    const sessionFailed = AsyncResult.isFailure(h.queries.session) && Option.isNone(sessionOption);

    const sessionState = Option.getOrElse(sessionOption, () => ({
      hasPassword: false,
      origin: "https://app.peal.social",
      user: null,
    }));

    const { origin, user } = sessionState;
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
              initialError: route.search.error ?? null,
              locale,
              next: route.search.next ?? null,
            },
          });
        }

        case "Signup": {
          return SignupPage(h, {
            key: "signup",
            props: {
              initialEmail: route.search.email ?? null,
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
              locale,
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
            section: { _tag: "System" },
            user,
          });
        }

        case "AdminWorkspaces":
        case "AdminWorkspaceDetail": {
          return renderStaffConsole(h, {
            locale,
            section: {
              _tag: "Workspaces",
              workspaceId: route._tag === "AdminWorkspaceDetail" ? route.params.workspaceId : null,
            },
            user,
          });
        }

        case "AdminUsers":
        case "AdminUserDetail": {
          return renderStaffConsole(h, {
            locale,
            section: {
              _tag: "Users",
              query: route._tag === "AdminUsers" ? (route.search.q ?? "") : route.params.userId,
            },
            user,
          });
        }

        case "AdminShortLinks": {
          return renderStaffConsole(h, {
            locale,
            section: { _tag: "ShortLinks", code: route.search.code ?? null },
            user,
          });
        }

        case "AdminBillingAccounts": {
          return renderStaffConsole(h, {
            locale,
            section: { _tag: "BillingAccounts" },
            user,
          });
        }

        case "AdminContractRequests": {
          return renderStaffConsole(h, {
            locale,
            section: { _tag: "ContractRequests" },
            user,
          });
        }

        case "AdminAudit": {
          return renderStaffConsole(h, {
            locale,
            section: { _tag: "Audit" },
            user,
          });
        }

        case "AdminRateLimits": {
          return renderStaffConsole(h, {
            locale,
            section: { _tag: "RateLimits" },
            user,
          });
        }

        case "AdminLegal": {
          return renderStaffConsole(h, {
            locale,
            section: { _tag: "Legal" },
            user,
          });
        }

        case "AdminNotFound":
        case "NotFound": {
          return plainFrame(
            h,
            { locale, title: tr.t("NotFoundPage.title") },
            h.div
              .class("flex flex-col gap-4")
              .children(
                h.p
                  .class("text-sm text-muted-foreground")
                  .children(tr.t("NotFoundPage.description")),
                uiLinkButton(h, { href: localizePath("/", locale) }).children(
                  tr.t("NotFoundPage.home"),
                ),
              ),
          );
        }

        // Root & setup
        case "Home":
        case "CreateWorkspace": {
          if (sessionFailed) {
            return plainFrame(
              h,
              { locale, title: tr.t("Metadata.title") },
              h.div.class("flex flex-col gap-4").children(
                uiAlert(h, {
                  description: tr.t("Refusals.unknown"),
                  variant: "destructive",
                }),
                uiButton(h, {
                  onPress: AppMsg.ClickedRetrySession(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("ChannelsPage.retry")),
              ),
            );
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
                origin,
                route,
                user,
                workspaceId: user.activeWorkspaceId,
              },
            });
          }

          const firstWord = user.name.trim().split(/\s+/u)[0] ?? "";

          const defaultName =
            route._tag === "Home" && firstWord !== ""
              ? tr.t("AppPage.defaultName", { name: firstWord })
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
            return plainFrame(
              h,
              { locale, title: tr.t("Metadata.title") },
              h.div.class("flex flex-col gap-4").children(
                uiAlert(h, {
                  description: tr.t("Refusals.unknown"),
                  variant: "destructive",
                }),
                uiButton(h, {
                  onPress: AppMsg.ClickedRetrySession(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("ChannelsPage.retry")),
              ),
            );
          }

          if (user === null || wsId === null) {
            return plainFrame(
              h,
              { locale, title: tr.t("SignInPage.title") },
              uiAlert(h, {
                description: tr.t("OAuth.signedOut"),
                variant: "destructive",
              }),
            );
          }

          return WorkspaceBoundary(h, {
            key: `workspace-${wsId}`,
            props: {
              locale,
              origin,
              route,
              user,
              workspaceId: wsId,
            },
          });
        }
      }
    };

    return withToasts(h, h.div.class("contents").children(renderRoute()));
  },
});
