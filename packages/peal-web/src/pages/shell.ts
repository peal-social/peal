import type { Renderer, View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowLeft,
  ArrowRightLeft,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Film,
  FileText,
  FolderOpen,
  HelpCircle,
  Home,
  Inbox,
  KeyRound,
  LogOut,
  Maximize2,
  Megaphone,
  Minus,
  Radio,
  Settings,
  Shield,
  Sparkles,
  Users,
  Webhook,
  X,
} from "lucide";
import type { IconNode } from "lucide";
import { icon } from "peal-ui/effect/icon";
import type { MenuItemEntry } from "peal-ui/effect/overlays";
import { TooltipTrigger } from "peal-ui/effect/overlays/tooltip-trigger";
import { pealMark } from "peal-ui/effect/peal-mark";
import {
  buttonClasses,
  uiButton,
  uiLinkButton,
  uiSkeleton,
  uiThemeToggle,
} from "peal-ui/effect/primitives";
import { uiWorkspaceShell } from "peal-ui/effect/workspace/shell";
import {
  uiAccountMenu,
  uiSidebarItem,
  uiSidebarSection,
  uiWorkspaceSwitcher,
} from "peal-ui/effect/workspace/sidebar";
import type { WorkspaceOption } from "peal-ui/effect/workspace/sidebar";
import { supportAttributes } from "peal-ui/lib/support/settings";
import type { ThemePreference } from "peal-ui/lib/theme";
import { newChat } from "#agent/panel-state.ts";
import type { PanelState } from "#agent/panel-state.ts";
import type { SessionUser } from "#app-context.ts";
import type { Translator } from "#i18n/translator.ts";
import { AgentPage } from "#pages/agent.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import {
  agentPanelKey,
  commandMenuKey,
  goKeys,
  newPostKey,
  shortcutSheetKey,
} from "#shell/keys.ts";
import { crumbHrefOf, navigationOf } from "#shell/navigation.ts";
import type { Navigation, Page } from "#shell/navigation.ts";
import { pageLabelOf, shortcutKeysOf } from "#shell/workspace-commands.ts";
import { PealSupport } from "#ui/widgets.ts";

export { pealMark } from "peal-ui/effect/peal-mark";

export interface HostedBrand {
  readonly accentColor: string | null;
  readonly logoUrl: string | null;
  readonly name: string;
}

const safeHexColor = /^#[0-9A-Fa-f]{6}$/u;

/** Centered plain frame for auth, legal, OAuth, and public pages. */
export const plainFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly brand?: HostedBrand;
    readonly locale: Locale;
    readonly path: string;
    readonly title?: string;
    readonly subtitle?: string;
    readonly wide?: boolean;
  },
  content: View.Content<Msg, R>,
) => {
  const brand = options.brand;
  const accent =
    brand?.accentColor !== null &&
    brand?.accentColor !== undefined &&
    safeHexColor.test(brand.accentColor)
      ? brand.accentColor
      : null;

  return h.div
    .class("flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10")
    .children(
      h.main.class(Html.classNames("w-full", options.wide ? "max-w-2xl" : "max-w-sm")).children(
        h.div
          .class("mb-6 flex flex-col items-center gap-2 text-center")
          .children(
            accent !== null &&
              h.div
                .attr("aria-hidden", "true")
                .class("mb-1 h-1 w-16 rounded-full")
                .style({ backgroundColor: accent }),
            brand !== undefined
              ? h.div
                  .class("inline-flex items-center gap-2 font-semibold text-foreground")
                  .children(
                    brand.logoUrl !== null
                      ? h.img
                          .attrs({ alt: brand.name, src: brand.logoUrl })
                          .class("h-8 max-w-44 object-contain")
                      : h.span(brand.name),
                  )
              : h.a
                  .attr("href", localizePath("/", options.locale))
                  .class("inline-flex items-center gap-2 font-semibold text-foreground")
                  .children(pealMark(h, "size-7"), h.span("Peal")),
            options.title !== undefined &&
              h.h1
                .class("mt-2 text-xl font-semibold tracking-tight text-foreground")
                .children(options.title),
            options.subtitle !== undefined &&
              h.p.class("text-sm text-muted-foreground").children(options.subtitle),
          ),
        h.div
          .class(
            "hairline overflow-hidden rounded-dialog bg-card text-sm text-card-foreground shadow-panel",
          )
          .children(
            accent !== null &&
              h.div
                .attr("aria-hidden", "true")
                .class("h-1 w-full")
                .style({ backgroundColor: accent }),
            h.div.class("p-5 sm:p-6").children(content),
          ),
        h.div
          .class("mt-5 flex items-center justify-center gap-2 text-xs text-muted-foreground")
          .children(
            h.a
              .attr("href", localizePath(options.path, "en"))
              .class(
                Html.classNames(
                  "rounded-md px-2 py-1.5 hover:text-foreground",
                  options.locale === "en" && "font-medium text-foreground",
                ),
              )
              .children("English"),
            h.span.attr("aria-hidden", "true").children("·"),
            h.a
              .attr("href", localizePath(options.path, "fr"))
              .class(
                Html.classNames(
                  "rounded-md px-2 py-1.5 hover:text-foreground",
                  options.locale === "fr" && "font-medium text-foreground",
                ),
              )
              .children("Français"),
          ),
      ),
    );
};

/** Setup frame for `/` (first workspace) and `/create` (no sidebar, no bottom bar). */
export const setupFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: Locale;
    readonly tr: Translator;
    readonly user: SessionUser;
    readonly backHref: string | null;
    readonly onSignOut: Msg;
  },
  content: View.Content<Msg, R>,
) =>
  h.div.class("flex min-h-screen flex-col bg-canvas").children(
    h.header
      .class("hairline-b flex min-h-12 items-center justify-between gap-2 px-4 sm:min-h-11 sm:px-6")
      .children(
        h.div.class("flex min-w-0 items-center gap-2 sm:gap-3").children(
          pealMark(h, "size-6 shrink-0"),
          h.span.class("text-sm font-semibold text-foreground").children("Peal"),
          options.backHref !== null &&
            uiLinkButton(h, {
              className: "ml-1",
              href: localizePath(options.backHref, options.locale),
              size: "xs",
              variant: "ghost",
            }).children(icon(h, ArrowLeft, "size-3.5"), options.tr.t("AppPage.back")),
        ),
        h.div
          .class("flex min-w-0 shrink-0 items-center gap-2 text-xs text-muted-foreground sm:gap-3")
          .children(
            h.span.class("hidden max-w-48 truncate sm:inline").children(options.user.email),
            uiButton(h, {
              onPress: options.onSignOut,
              size: "xs",
              variant: "ghost",
            }).children(icon(h, LogOut, "size-3.5"), options.tr.t("UserMenu.signOut")),
          ),
      ),
    h.main
      .class("flex flex-1 items-center justify-center px-4 py-8 sm:py-10")
      .children(h.div.class("w-full max-w-lg").children(content)),
  );

const pageIconMap: Partial<Record<Page, IconNode>> = {
  ads: Megaphone,
  agent: Bot,
  analytics: BarChart3,
  apiKeys: KeyRound,
  blogs: BookOpen,
  channels: Radio,
  editor: Film,
  home: Home,
  inbox: Inbox,
  media: FolderOpen,
  notifications: Bell,
  partner: Users,
  platforms: Sparkles,
  posts: FileText,
  webhooks: Webhook,
};

export interface WorkspaceFrameOptions<Msg, R = never> {
  readonly locale: Locale;
  readonly tr: Translator;
  readonly user: SessionUser;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaces: readonly WorkspaceOption[];
  readonly pathname: string;
  readonly permissions: readonly string[];
  readonly permissionsPending?: boolean;
  readonly unreadNotifications: number;
  readonly sidebarCollapsed: boolean;
  readonly switcherOpen: boolean;
  readonly accountMenuOpen: boolean;
  readonly mobileMenuOpen: boolean;
  readonly agentPanel?: PanelState;
  readonly agentPanelOpen?: boolean;
  readonly onAdoptAgentChat?: (chatId: string) => Msg;
  readonly onCloseAgentTab?: (chatId: string) => Msg;
  readonly onPressAgentTab?: (chatId: string) => Msg;
  readonly onToggleSidebar: Msg;
  readonly onOpenSwitcher: () => Msg;
  readonly onCloseSwitcher: () => Msg;
  readonly onSelectWorkspace: (workspaceId: string) => Msg;
  readonly onCreateWorkspace: Msg;
  readonly onNewPost?: Msg;
  readonly onOpenAccountMenu: () => Msg;
  readonly onCloseAccountMenu: () => Msg;
  readonly onSelectAccountAction: (action: string) => Msg;
  readonly onToggleAgentPanel?: Msg;
  readonly onCloseAgentPanel?: Msg;
  readonly onOpenMobileMenu: Msg;
  readonly onCloseMobileMenu: Msg;
  readonly onOpenCommandMenu?: Msg;
  readonly onOpenShortcuts?: Msg;
  readonly onStopImpersonating?: Msg;
  readonly stoppingImpersonation?: boolean;
  readonly supportUnread?: number;
  readonly supportWebsiteId?: string | null;
  readonly theme?: ThemePreference;
  readonly onChangeTheme?: (preference: ThemePreference) => Msg;
  readonly actions?: View.Content<Msg, R>;
  readonly notice?: View.Input<Msg, R>;
  readonly overlays?: View.Input<Msg, R>;
  readonly pageTitleOverride?: string;
  /** The page title is an identifier, such as a post's code (`uiWorkspaceShell`'s `titleIsIdentifier`). */
  readonly titleIsIdentifier?: boolean;
  /** Drawn in the page heading after its title, such as a post's first line. */
  readonly titleDetail?: View.Input<Msg, R>;
  /** Drawn right after the breadcrumb, such as a page's ⋯ menu. */
  readonly titleAccessory?: View.Input<Msg, R>;
  /** The page heading, for moving focus to it (`uiWorkspaceShell`'s `headingRef`). */
  readonly headingRef?: Renderer.Ref<HTMLHeadingElement>;
}

/**
 * Dense keyboard-first workspace shell backed by `uiWorkspaceShell`:
 * - wider than `880px`, an `8px` `--canvas` gutter above and after the panel,
 *   with the `36px` bottom tray (or nothing) below it
 * - Collapsible `244px` / `52px` left sidebar rail with workspace switcher,
 *   dense `28px` nav items `1px` apart, section drill-down, and consolidated
 *   account menu; at `880px` and narrower it opens as a `uiDrawer` from the
 *   header's menu button instead
 * - Inset `rounded-xl` `--surface-1` panel (hairline + `--shadow-panel`) wider
 *   than `880px`, full-bleed at `880px` and narrower
 * - Sticky `43px` location header (`--workspace-header-height`) with breadcrumbs + `<h1>` + right actions
 */
export const workspaceFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: WorkspaceFrameOptions<Msg, R>,
  content: View.Content<Msg, R>,
) => {
  const nav: Navigation = navigationOf({
    pathname: options.pathname,
    permissions: options.permissions,
    workspace: options.workspaceId,
  });

  const activeTitle =
    options.pageTitleOverride ??
    (nav.breadcrumb.page === null ? "Peal" : pageLabelOf(options.tr, nav.breadcrumb.page));

  const linkHref = (path: string): string => localizePath(path, options.locale);
  const isStaff = options.user.role?.split(",").some((r) => r.trim() === "admin") ?? false;
  const otherMode = nav.mode === "studio" ? "api" : "studio";
  const otherModeHref = nav.modes[otherMode];

  const supportWebsiteId =
    options.user.impersonatedBy === null ? (options.supportWebsiteId ?? null) : null;

  const accountItems: MenuItemEntry[] = [
    ...(nav.section !== "settings"
      ? [
          {
            label: options.tr.t("WorkspaceShell.pages.account"),
            value: `nav:/${options.workspaceId}/settings/account`,
          },
          {
            label: options.tr.t("WorkspaceShell.pages.preferences"),
            value: `nav:/${options.workspaceId}/settings/account/preferences`,
          },
          {
            label:
              options.unreadNotifications > 0
                ? `${options.tr.t("WorkspaceShell.pages.notifications")} (${options.unreadNotifications})`
                : options.tr.t("WorkspaceShell.pages.notifications"),
            value: `nav:/${options.workspaceId}/notifications`,
          },
        ]
      : []),
    ...(supportWebsiteId !== null
      ? [
          {
            label:
              (options.supportUnread ?? 0) > 0
                ? `${options.tr.t("UserMenu.support")} (${String(options.supportUnread)})`
                : options.tr.t("UserMenu.support"),
            separatorBefore: nav.section !== "settings",
            value: "action:support",
          },
        ]
      : []),
    {
      label: options.tr.t("WorkspaceShell.docs"),
      separatorBefore: nav.section !== "settings" && supportWebsiteId === null,
      value: "external:docs",
    },
    {
      destructive: true,
      label: options.tr.t("UserMenu.signOut"),
      separatorBefore: true,
      value: "action:signout",
    },
  ];

  const renderSidebar = (surface: "desktop" | "mobile") => {
    const isMobile = surface === "mobile";
    const isCollapsed = isMobile ? false : options.sidebarCollapsed;
    const keyPrefix = isMobile ? "mobile-" : "";
    const closeOnPress = isMobile ? { onPress: options.onCloseMobileMenu } : {};

    return h.nav
      .attr("aria-label", options.tr.t("WorkspaceShell.label"))
      .class("flex min-h-0 flex-1 flex-col gap-2")
      .children(
        uiWorkspaceSwitcher(h, {
          collapsed: isCollapsed,
          createLabel: options.tr.t("WorkspaceShell.workspaces.create"),
          currentName: options.workspaceName,
          key: `${keyPrefix}ws-switcher-${options.workspaceId}`,
          newActionLabel: options.tr.t("WorkspaceShell.pages.newPost"),
          newActionShortcut: shortcutKeysOf(newPostKey),
          onClose: options.onCloseSwitcher,
          onCreateWorkspace: options.onCreateWorkspace,
          ...(options.onNewPost !== undefined ? { onNewAction: options.onNewPost } : {}),
          onOpen: options.onOpenSwitcher,
          ...(options.onOpenCommandMenu !== undefined
            ? { onOpenCommand: options.onOpenCommandMenu }
            : {}),
          onSelectWorkspace: options.onSelectWorkspace,
          open: isMobile
            ? options.switcherOpen && options.mobileMenuOpen
            : options.switcherOpen && !options.mobileMenuOpen,
          searchLabel: options.tr.t("CommandMenu.trigger"),
          searchShortcut: shortcutKeysOf(commandMenuKey),
          workspaces: options.workspaces,
        }),
        h.div.class("flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5").children(
          options.permissionsPending === true
            ? h.div
                .class("flex flex-col gap-1 px-1 py-0.5")
                .children(
                  uiSkeleton(h, "h-7 w-full rounded-lg"),
                  uiSkeleton(h, "h-7 w-full rounded-lg"),
                  uiSkeleton(h, "h-7 w-full rounded-lg"),
                  uiSkeleton(h, "h-7 w-full rounded-lg"),
                )
            : nav.section !== "settings"
              ? nav.groups.map((group, gi) =>
                  group.group === null
                    ? h.div
                        .key(`g-${gi}`)
                        .class("flex flex-col gap-px")
                        .children(
                          ...group.links.map((item) => {
                            const itemIcon = pageIconMap[item.page];
                            const goLetter = goKeys[item.page];

                            return uiSidebarItem(h, {
                              active: item.current,
                              collapsed: isCollapsed,
                              href: linkHref(item.href),
                              ...(itemIcon !== undefined ? { icon: itemIcon } : {}),
                              label: pageLabelOf(options.tr, item.page),
                              ...closeOnPress,
                              ...(goLetter !== undefined
                                ? { shortcut: ["G", goLetter.toUpperCase()] }
                                : {}),
                            });
                          }),
                        )
                    : uiSidebarSection(h, {
                        children: group.links.map((item) => {
                          const itemIcon = pageIconMap[item.page];
                          const goLetter = goKeys[item.page];

                          return uiSidebarItem(h, {
                            active: item.current,
                            collapsed: isCollapsed,
                            href: linkHref(item.href),
                            ...(itemIcon !== undefined ? { icon: itemIcon } : {}),
                            label: pageLabelOf(options.tr, item.page),
                            ...closeOnPress,
                            ...(goLetter !== undefined
                              ? { shortcut: ["G", goLetter.toUpperCase()] }
                              : {}),
                          });
                        }),
                        collapsed: isCollapsed,
                        title: options.tr.t(`WorkspaceShell.groups.${group.group}`),
                      }),
                )
              : h.div.class("flex flex-col").children(
                  uiSidebarItem(h, {
                    className: "rounded-full text-ink-tertiary hover:text-foreground",
                    collapsed: isCollapsed,
                    href: linkHref(`/${options.workspaceId}`),
                    icon: ArrowLeft,
                    label: options.tr.t("WorkspaceShell.back", {
                      section: options.tr.t(`WorkspaceShell.sections.${nav.section}`),
                    }),
                    ...closeOnPress,
                  }),
                  ...nav.sectionGroups.map((group, gi) =>
                    group.group === null
                      ? h.div
                          .key(`sg-${gi}`)
                          .class("mt-2 flex flex-col gap-px")
                          .children(
                            ...group.links.map((item) =>
                              uiSidebarItem(h, {
                                active: item.current,
                                ...(item.page === "notifications" && options.unreadNotifications > 0
                                  ? { badge: options.unreadNotifications }
                                  : {}),
                                collapsed: isCollapsed,
                                href: linkHref(item.href),
                                label: pageLabelOf(options.tr, item.page),
                                ...closeOnPress,
                              }),
                            ),
                          )
                      : uiSidebarSection(h, {
                          children: group.links.map((item) =>
                            uiSidebarItem(h, {
                              active: item.current,
                              ...(item.page === "notifications" && options.unreadNotifications > 0
                                ? { badge: options.unreadNotifications }
                                : {}),
                              collapsed: isCollapsed,
                              href: linkHref(item.href),
                              label: pageLabelOf(options.tr, item.page),
                              ...closeOnPress,
                            }),
                          ),
                          collapsed: isCollapsed,
                          title: options.tr.t(`WorkspaceShell.sectionGroups.${group.group}`),
                        }),
                  ),
                ),
        ),
        // Rail footer: quiet Settings, Mode switch, Admin (staff), and consolidated Account menu
        h.div
          .attr("data-slot", "sidebar-footer")
          .class("flex shrink-0 flex-col gap-px pt-2")
          .children(
            nav.section !== "settings" &&
              uiSidebarItem(h, {
                collapsed: isCollapsed,
                href: linkHref(nav.settings.href),
                icon: Settings,
                label: options.tr.t("WorkspaceShell.sections.settings"),
                ...closeOnPress,
                shortcut: ["G", "S"],
              }),
            otherModeHref !== null &&
              uiSidebarItem(h, {
                collapsed: isCollapsed,
                href: linkHref(otherModeHref),
                icon: ArrowRightLeft,
                label:
                  nav.mode === "studio"
                    ? options.tr.t("WorkspaceShell.modes.api")
                    : options.tr.t("WorkspaceShell.modes.studio"),
                ...closeOnPress,
              }),
            isStaff &&
              uiSidebarItem(h, {
                collapsed: isCollapsed,
                href: linkHref("/admin"),
                icon: Shield,
                label: options.tr.t("WorkspaceShell.admin"),
                ...closeOnPress,
              }),
            h.div.class("mt-1 flex items-center").children(
              uiAccountMenu(h, {
                collapsed: isCollapsed,
                items: accountItems,
                key: `${keyPrefix}account-menu-${options.workspaceId}`,
                name: options.user.name || options.user.email,
                onClose: options.onCloseAccountMenu,
                onOpen: options.onOpenAccountMenu,
                onSelect: options.onSelectAccountAction,
                open: isMobile
                  ? options.accountMenuOpen && options.mobileMenuOpen
                  : options.accountMenuOpen && !options.mobileMenuOpen,
                unreadBadge: options.unreadNotifications,
              }),
            ),
          ),
      );
  };

  const sidebar = renderSidebar("desktop");
  const mobileSidebar = renderSidebar("mobile");

  const sidebarBottom = h.div.class("flex w-full items-center justify-between gap-1").children(
    options.onOpenShortcuts !== undefined &&
      TooltipTrigger(h, {
        key: "sidebar-shortcuts",
        onEmit: { Pressed: () => options.onOpenShortcuts },
        props: {
          className: buttonClasses(
            "ghost",
            "icon-xs",
            "rounded-lg text-ink-tertiary hover:text-foreground",
          ),
          label: options.tr.t("WorkspaceShell.shortcuts"),
          shortcut: shortcutKeysOf(shortcutSheetKey),
          side: "top",
        },
        slots: { content: icon(h, HelpCircle, "size-3.5") },
      }),
    !options.sidebarCollapsed &&
      options.theme !== undefined &&
      options.onChangeTheme !== undefined &&
      uiThemeToggle(h, {
        compact: true,
        onChange: options.onChangeTheme,
        preference: options.theme,
      }),
  );

  const mobileSidebarBottom =
    options.theme !== undefined && options.onChangeTheme !== undefined
      ? h.div.class("flex w-full items-center justify-between gap-2").children(
          uiThemeToggle(h, {
            compact: true,
            onChange: options.onChangeTheme,
            preference: options.theme,
          }),
        )
      : undefined;

  const activePanelChat =
    options.agentPanel !== undefined
      ? options.agentPanel.shown
      : options.agentPanelOpen === true
        ? newChat
        : null;
  const openTabs = options.agentPanel?.tabs ?? [];

  const bottomTray =
    options.onToggleAgentPanel !== undefined
      ? h.div.class("flex items-center gap-1").children(
          TooltipTrigger(h, {
            key: "agent-dock-toggle",
            onEmit: { Pressed: () => options.onToggleAgentPanel },
            props: {
              ariaLabel: options.tr.t("Agent.dock.agent"),
              className: buttonClasses(
                "ghost",
                "xs",
                "h-7 rounded-lg pl-2.5 pr-3 text-ui-xs font-medium text-ink-tertiary hover:text-foreground",
              ),
              label: options.tr.t("Agent.dock.toggle"),
              shortcut: shortcutKeysOf(agentPanelKey),
              side: "top",
            },
            slots: {
              content: [icon(h, Bot, "size-3.5"), options.tr.t("Agent.dock.agent")],
            },
          }),
          openTabs.length > 0 &&
            h.div
              .attrs({ "aria-label": options.tr.t("Agent.dock.tabs"), role: "group" })
              .class("flex items-center gap-1")
              .children(
                ...openTabs.map((tabId, index) => {
                  const tabLabel = `#${String(index + 1)}`;

                  return h.div
                    .key(tabId)
                    .class("inline-flex items-center gap-0.5 rounded-md bg-surface-2 px-1")
                    .children(
                      options.onPressAgentTab !== undefined &&
                        uiButton(h, {
                          className: "h-6 px-1.5 text-ui-xs",
                          onPress: options.onPressAgentTab(tabId),
                          size: "xs",
                          variant: activePanelChat === tabId ? "brand" : "ghost",
                        }).children(tabLabel),
                      options.onCloseAgentTab !== undefined &&
                        uiButton(h, {
                          ariaLabel: options.tr.t("Agent.dock.closeTab", { title: tabLabel }),
                          onPress: options.onCloseAgentTab(tabId),
                          size: "icon-xs",
                          variant: "ghost",
                        }).children(icon(h, X, "size-3")),
                    );
                }),
              ),
        )
      : undefined;

  const impersonationBanner =
    options.user.impersonatedBy !== null
      ? h.div
          .attr("role", "status")
          .class(
            "flex items-center justify-between gap-3 border-b border-warning/30 bg-warning-tint px-4 py-1.5 text-xs font-medium text-warning-text",
          )
          .children(
            h.span(
              options.tr.t("Impersonation.notice", {
                email: options.user.email,
                name: options.user.name || options.user.email,
              }),
            ),
            options.onStopImpersonating !== undefined &&
              uiButton(h, {
                disabled: options.stoppingImpersonation === true,
                onPress: options.onStopImpersonating,
                size: "xs",
                variant: "outline",
              }).children(
                options.stoppingImpersonation === true
                  ? options.tr.t("Impersonation.stopping")
                  : options.tr.t("Impersonation.stop"),
              ),
          )
      : false;

  const banner =
    impersonationBanner !== false ||
    (options.notice !== undefined && options.notice !== false && options.notice !== null)
      ? h.div.class("flex flex-col").children(impersonationBanner, options.notice)
      : undefined;

  const agentFloatingPanel =
    activePanelChat !== null
      ? h.section
          .attrs({
            "aria-label": options.tr.t("Agent.panel.label"),
            "data-slot": "agent-drawer",
            role: "region",
          })
          .class(
            "hairline-strong rounded-dialog fixed inset-x-2 bottom-11 z-40 flex h-128 flex-col overflow-hidden bg-popover shadow-dialog sm:left-auto sm:right-4 sm:w-full sm:max-w-md",
          )
          .children(
            h.div
              .class(
                "hairline-b flex h-(--workspace-header-height) shrink-0 items-center justify-between px-3",
              )
              .children(
                h.span
                  .class("inline-flex items-center gap-2 text-ui font-medium text-foreground")
                  .children(icon(h, Bot, "size-4 text-brand"), options.tr.t("Agent.panel.label")),
                h.div.class("flex items-center gap-1").children(
                  TooltipTrigger(h, {
                    key: "agent-panel-full-page",
                    props: {
                      className: buttonClasses("ghost", "icon-xs"),
                      href: linkHref(
                        activePanelChat === newChat
                          ? `/${options.workspaceId}/agent`
                          : `/${options.workspaceId}/agent/${activePanelChat}`,
                      ),
                      label: options.tr.t("Agent.panel.fullPage"),
                    },
                    slots: { content: icon(h, Maximize2, "size-3.5") },
                  }),
                  options.onToggleAgentPanel !== undefined &&
                    TooltipTrigger(h, {
                      key: "agent-panel-minimize",
                      onEmit: { Pressed: () => options.onToggleAgentPanel },
                      props: {
                        className: buttonClasses("ghost", "icon-xs"),
                        label: options.tr.t("Agent.panel.minimize"),
                        shortcut: shortcutKeysOf(agentPanelKey),
                      },
                      slots: { content: icon(h, Minus, "size-3.5") },
                    }),
                  options.onCloseAgentPanel !== undefined &&
                    TooltipTrigger(h, {
                      key: "agent-panel-close",
                      onEmit: { Pressed: () => options.onCloseAgentPanel },
                      props: {
                        className: buttonClasses("ghost", "icon-xs"),
                        label: options.tr.t("Agent.panel.close"),
                      },
                      slots: { content: icon(h, X, "size-3.5") },
                    }),
                ),
              ),
            h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
              AgentPage(h, {
                key: `agent-drawer-${options.workspaceId}-${activePanelChat}`,
                ...(options.onAdoptAgentChat !== undefined
                  ? {
                      onEmit: (event) =>
                        event._tag === "StartedChat"
                          ? options.onAdoptAgentChat?.(event.chatId)
                          : undefined,
                    }
                  : {}),
                props: {
                  chatId: activePanelChat === newChat ? null : activePanelChat,
                  compact: true,
                  locale: options.locale,
                  userId: options.user.id,
                  workspaceId: options.workspaceId,
                },
              }),
            ),
          )
      : false;

  const breadcrumbs = nav.breadcrumb.trail.map((crumb) => ({
    href: linkHref(crumbHrefOf(options.workspaceId, crumb, nav.site)),
    label: pageLabelOf(options.tr, crumb),
  }));

  const supportElement =
    supportWebsiteId === null
      ? false
      : PealSupport(h).attrs(
          Object.fromEntries(
            Object.entries(
              supportAttributes(supportWebsiteId, {
                locale: options.locale,
                person: {
                  email: options.user.email,
                  name: options.user.name || options.user.email,
                  userId: options.user.id,
                  workspaceId: options.workspaceId,
                },
                placement: "menu",
                source: "app",
              }),
            ).filter((entry): entry is [string, string] => entry[1] !== undefined),
          ),
        );

  return uiWorkspaceShell(h, {
    ...(options.actions !== undefined ? { actions: options.actions } : {}),
    ...(banner !== undefined ? { banner } : {}),
    ...(bottomTray !== undefined ? { bottomTray } : {}),
    breadcrumbLabel: options.tr.t("WorkspaceShell.breadcrumb"),
    breadcrumbs,
    collapseLabel: options.tr.t("WorkspaceShell.collapseSidebar"),
    collapsed: options.sidebarCollapsed,
    drawerKey: `mobile-nav-${options.workspaceId}`,
    expandLabel: options.tr.t("WorkspaceShell.expandSidebar"),
    ...(options.headingRef !== undefined ? { headingRef: options.headingRef } : {}),
    main: content,
    mobileMenuLabel: options.tr.t("WorkspaceShell.openMenu"),
    mobileNavLabel: options.tr.t("WorkspaceShell.label"),
    mobileOpen: options.mobileMenuOpen,
    mobileSidebar,
    ...(mobileSidebarBottom !== undefined ? { mobileSidebarBottom } : {}),
    onCloseMobile: options.onCloseMobileMenu,
    onOpenMobile: options.onOpenMobileMenu,
    onToggleCollapsed: options.onToggleSidebar,
    overlays: h.div
      .class("contents")
      .children(agentFloatingPanel, supportElement, options.overlays),
    sidebar,
    sidebarBottom,
    title: activeTitle,
    ...(options.titleIsIdentifier === true ? { titleIsIdentifier: true } : {}),
    ...(options.titleDetail !== undefined ? { titleDetail: options.titleDetail } : {}),
    ...(options.titleAccessory !== undefined ? { titleAccessory: options.titleAccessory } : {}),
  });
};
