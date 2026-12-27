import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog, DialogTrigger } from "effect/ui/kit";
import { cx } from "../../tokens/cx.ts";
import type { PealIconNode } from "../PealIcon.ts";
import { PealIcon, pealIcons } from "../PealIcon.ts";
import { PealMarkSvg } from "../PealMarkSvg.ts";

/** Top-level workspace navigation items in the Peal dashboard shell. */
export type PealNavId = "overview" | "publish" | "media" | "analytics" | "ads" | "settings";

/** Settings navigation items grouped into Workspace, Developers, and Account. */
export type PealSettingsNavId =
  | "general"
  | "connections"
  | "members"
  | "billing"
  | "security"
  | "apiKeys"
  | "oauthApps"
  | "mcp"
  | "webhooks"
  | "logs"
  | "accountGeneral"
  | "accountSecurity"
  | "accountAppearance"
  | "accountNotifications";

export type PealThemeMode = "system" | "light" | "dark";

export interface PealNavItem {
  readonly badge?: string;
  readonly href: string;
  readonly id: PealNavId;
  readonly label: string;
}

export interface PealSettingsNavItem {
  /** Number of things on that page that need someone. */
  readonly badge?: string;
  readonly group: "Workspace" | "Developers" | "Account";
  readonly href: string;
  readonly id: PealSettingsNavId;
  readonly label: string;
}

export interface WorkspaceOption {
  readonly id: string;
  readonly logoColor: string;
  readonly logoInitials: string;
  readonly name: string;
  readonly slug: string;
}

export interface AppShellOptions<
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
> {
  readonly activeNav: PealNavId;
  readonly activeSettingsNav?: PealSettingsNavId | undefined;
  readonly activeWorkspace: WorkspaceOption;
  readonly backToWorkspaceHref: string;
  readonly children: C;
  readonly expiringConnectionsCount?: number | undefined;
  readonly headerActions?: A;
  readonly mobileMenuOpen: boolean;
  readonly navItems: readonly PealNavItem[];
  readonly onBackToWorkspace: M;
  readonly onClosePopovers: M;
  readonly onCreateWorkspace: M;
  readonly onNavigate: (id: PealNavId) => M;
  readonly onNavigateSettings: (id: PealSettingsNavId) => M;
  readonly onOpenCommandPalette?: M | undefined;
  readonly onOpenConnectionsHealth?: M | undefined;
  readonly onSelectWorkspace: (workspaceId: string) => M;
  readonly onSignOut: M;
  readonly onToggleMobileMenu: M;
  readonly onToggleWorkspaceMenu: M;
  readonly pageTitle: string;
  readonly settingsNavItems: readonly PealSettingsNavItem[];
  readonly sidebarMode: "workspace" | "settings";
  /** Settings keep to a reading width. Everything else takes the whole canvas. */
  readonly narrow?: boolean | undefined;
  readonly workspaceMenuOpen: boolean;
  readonly workspaces: readonly WorkspaceOption[];
}

const navIcons: Readonly<Record<PealNavId, PealIconNode>> = {
  ads: pealIcons.trendingUp,
  analytics: pealIcons.barChart3,
  media: pealIcons.image,
  overview: pealIcons.layoutGrid,
  publish: pealIcons.calendar,
  settings: pealIcons.settings,
};

const settingsIcons: Readonly<Record<PealSettingsNavId, PealIconNode>> = {
  accountAppearance: pealIcons.sunMoon,
  accountGeneral: pealIcons.user,
  accountNotifications: pealIcons.bell,
  accountSecurity: pealIcons.shield,
  apiKeys: pealIcons.keyRound,
  billing: pealIcons.creditCard,
  connections: pealIcons.link2,
  general: pealIcons.slidersHorizontal,
  logs: pealIcons.scrollText,
  mcp: pealIcons.terminal,
  members: pealIcons.users,
  oauthApps: pealIcons.appWindow,
  security: pealIcons.shield,
  webhooks: pealIcons.webhook,
};

const settingsGroups: readonly ("Workspace" | "Developers" | "Account")[] = [
  "Workspace",
  "Developers",
  "Account",
];

const isPlainPrimaryClick = (event: Html.PointerPayload): boolean =>
  event.button === 0 && !event.meta && !event.ctrl && !event.shift && !event.alt;

/** Navigation link item with crisp elevated active card pill. */
const renderSidebarLink = <M>(
  h: Html.H<M>,
  options: {
    readonly active: boolean;
    readonly badge?: string | undefined;
    readonly href: string;
    readonly icon: PealIconNode;
    readonly key: string;
    readonly label: string;
    readonly onPress: M;
  },
) =>
  h.a
    .key(options.key)
    .attrs({
      "aria-current": options.active ? "page" : undefined,
      "data-slot": "sidebar-link",
      href: options.href,
    })
    .class(
      cx(
        "group relative flex h-8 scroll-my-2 items-center gap-4 rounded-lg border px-2 text-sm font-medium transition-colors duration-75",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        options.active
          ? "border-gray-200 bg-white text-black shadow-xs dark:border-obsidian-800 dark:bg-obsidian-900 dark:text-white"
          : "border-transparent text-gray-500 hover:text-black dark:text-obsidian-400 dark:hover:text-obsidian-100",
      ),
    )
    .on("click", (event) => (isPlainPrimaryClick(event) ? options.onPress : undefined), {
      preventDefault: true,
    })
    .children(
      PealIcon(h, options.icon, "h-[15px] w-[15px] shrink-0"),
      h.span.class("min-w-0 flex-1 truncate").children(options.label),
      options.badge !== undefined &&
        h.span
          .class("text-xs tabular-nums text-gray-500 dark:text-obsidian-400")
          .children(options.badge),
    );

const connectionAlertsLabel = (count: number): string =>
  count === 1 ? "1 connection alert" : `${String(count)} connection alerts`;

/** Sidebar top brand header with logo + quick health bell + OmniSearch trigger. */
const renderSidebarBrandHeader = <M>(
  h: Html.H<M>,
  options: {
    readonly activeWorkspace: WorkspaceOption;
    readonly brandIdPrefix: string;
    readonly expiringConnectionsCount?: number | undefined;
    readonly onCloseMobileMenu?: M | undefined;
    readonly onNavigateHome: M;
    readonly onOpenCommandPalette?: M | undefined;
    readonly onOpenConnectionsHealth?: M | undefined;
  },
) => {
  const expiring = options.expiringConnectionsCount ?? 0;

  return h.div
    .class("flex shrink-0 flex-row items-center justify-between px-3 pt-3.5 pb-2")
    .children(
      h.button
        .attrs({
          "aria-label": "Peal home",
          type: "button",
        })
        .class(
          "inline-flex items-center gap-2 rounded-lg px-1 py-0.5 text-left transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
        )
        .on("click", options.onNavigateHome)
        .children(PealMarkSvg(h, { idPrefix: options.brandIdPrefix, size: 24 })),
      h.div.class("flex items-center gap-1").children(
        options.onOpenConnectionsHealth !== undefined &&
          expiring > 0 &&
          h.button
            .attrs({
              "aria-label": connectionAlertsLabel(expiring),
              "data-slot": "icon-button",
              type: "button",
            })
            .class(
              "relative inline-flex h-8 w-8 items-center justify-center rounded-full text-black transition-colors hover:bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-white dark:hover:bg-obsidian-700 cursor-pointer",
            )
            .on("click", options.onOpenConnectionsHealth)
            .children(
              h.span
                .attr("aria-hidden", "true")
                .class("relative inline-flex")
                .children(
                  PealIcon(h, pealIcons.bell, "h-4 w-4"),
                  h.span.class(
                    "absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-gray-100 dark:ring-obsidian-950",
                  ),
                ),
            ),
        options.onOpenCommandPalette !== undefined &&
          h.button
            .attrs({
              "aria-label": "Search",
              "data-slot": "icon-button",
              title: "Search (⌘K)",
              type: "button",
            })
            .class(
              "inline-flex h-8 w-8 items-center justify-center rounded-full text-black transition-colors hover:bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-white dark:hover:bg-obsidian-700 cursor-pointer",
            )
            .on("click", options.onOpenCommandPalette)
            .children(PealIcon(h, pealIcons.search, "h-4 w-4")),
        options.onCloseMobileMenu !== undefined &&
          h.button
            .attrs({
              "aria-label": "Close navigation",
              "data-slot": "dialog-close",
              type: "button",
            })
            .class(
              "inline-flex h-8 w-8 items-center justify-center rounded-full text-black transition-colors hover:bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-white dark:hover:bg-obsidian-700 cursor-pointer",
            )
            .on("click", options.onCloseMobileMenu)
            .children(PealIcon(h, pealIcons.x, "h-4 w-4")),
      ),
    );
};

const makeSidebarMenuContainer = <M>(h: Html.H<M>, open: boolean, onClosePopovers: M) =>
  open
    ? h.div
        .class("relative shrink-0")
        .on("keydown", ({ key }) => (key === "Escape" ? onClosePopovers : undefined), {
          preventDefault: true,
        })
    : h.div.class("relative shrink-0");

const menuItemClass =
  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-gray-950 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11 dark:text-white dark:hover:bg-obsidian-700";

const renderMenuItem = <M>(h: Html.H<M>, label: string, onPress: M) =>
  h.button
    .key(`menu-${label}`)
    .attrs({ role: "menuitem", type: "button" })
    .class(menuItemClass)
    .on("click", onPress)
    .children(label);

const renderWorkspaceAvatar = <M>(h: Html.H<M>, workspace: WorkspaceOption) =>
  h.span
    .attr("aria-hidden", "true")
    .class(
      cx(
        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-medium text-white",
        workspace.logoColor,
      ),
    )
    .children(workspace.logoInitials);

/** Sidebar footer: the current workspace, which opens the list of workspaces and the account. */
const renderWorkspaceMenu = <M>(
  h: Html.H<M>,
  options: {
    readonly activeWorkspace: WorkspaceOption;
    readonly onClosePopovers: M;
    readonly onCreateWorkspace: M;
    readonly onNavigateSettings: (id: PealSettingsNavId) => M;
    readonly onSelectWorkspace: (workspaceId: string) => M;
    readonly onSignOut: M;
    readonly onToggleMenu: M;
    readonly open: boolean;
    readonly workspaces: readonly WorkspaceOption[];
  },
) =>
  makeSidebarMenuContainer(h, options.open, options.onClosePopovers).children(
    h.button
      .attrs({
        "aria-expanded": options.open ? "true" : "false",
        "aria-haspopup": "menu",
        "data-slot": "sidebar-link",
        type: "button",
      })
      .class(
        "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm text-gray-950 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-white dark:hover:bg-obsidian-900",
      )
      .on("click", options.onToggleMenu)
      .children(
        renderWorkspaceAvatar(h, options.activeWorkspace),
        h.span.class("min-w-0 flex-1 truncate").children(options.activeWorkspace.name),
        PealIcon(h, pealIcons.chevronDown, "h-4 w-4 shrink-0"),
      ),
    options.open &&
      h.div
        .attrs({
          "aria-label": "Workspaces and account",
          "data-viewport-cap": "popover-scroll",
          role: "menu",
        })
        .class(
          "absolute bottom-full left-0 z-50 mb-1 w-full min-w-50 rounded-xl border border-gray-200 bg-white p-1.5 shadow-xl dark:border-obsidian-700 dark:bg-obsidian-800",
        )
        .children(
          options.workspaces.map((workspace) =>
            h.button
              .key(`switcher-${workspace.id}`)
              .attrs({
                "aria-current": workspace.id === options.activeWorkspace.id ? "true" : undefined,
                role: "menuitem",
                type: "button",
              })
              .class(menuItemClass)
              .on("click", options.onSelectWorkspace(workspace.id))
              .children(
                renderWorkspaceAvatar(h, workspace),
                h.span.class("min-w-0 truncate").children(workspace.name),
              ),
          ),
          h.div
            .attr("role", "separator")
            .class("-mx-1.5 my-1.5 h-px bg-gray-200 dark:bg-obsidian-700"),
          renderMenuItem(h, "New workspace", options.onCreateWorkspace),
          renderMenuItem(h, "Account settings", options.onNavigateSettings("accountGeneral")),
          renderMenuItem(h, "Log out", options.onSignOut),
        ),
  );

const externalLinkClass =
  "flex h-7 items-center gap-4 rounded-lg px-2 text-sm font-medium text-gray-500 transition-colors hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-400 dark:hover:text-obsidian-100";

const renderExternalLink = <M>(
  h: Html.H<M>,
  options: { readonly hintId: string; readonly href: string; readonly label: string },
) =>
  h.a
    .key(options.href)
    .attrs({
      "aria-describedby": options.hintId,
      "data-slot": "sidebar-link",
      href: options.href,
      rel: "noopener noreferrer",
      target: "_blank",
    })
    .class(externalLinkClass)
    .children(
      PealIcon(h, pealIcons.arrowUpRight, "h-[15px] w-[15px] shrink-0"),
      h.span.class("truncate").children(options.label),
    );

const renderWorkspaceSidebarContent = <M>(
  h: Html.H<M>,
  options: {
    readonly activeNav: PealNavId;
    readonly navItems: readonly PealNavItem[];
    readonly onNavigate: (id: PealNavId) => M;
  },
) =>
  h.nav
    .attr("aria-label", "Primary navigation")
    .class("flex-1 space-y-1 overflow-y-auto px-2 py-2")
    .children(
      options.navItems.map((item) =>
        renderSidebarLink(h, {
          active: item.id === options.activeNav,
          badge: item.badge,
          href: item.href,
          icon: navIcons[item.id],
          key: item.id,
          label: item.label,
          onPress: options.onNavigate(item.id),
        }),
      ),
    );

const renderSettingsSidebarContent = <M>(
  h: Html.H<M>,
  options: {
    readonly activeSettingsNav?: PealSettingsNavId | undefined;
    readonly items: readonly PealSettingsNavItem[];
    readonly onNavigateSettings: (id: PealSettingsNavId) => M;
  },
) =>
  h.nav
    .attr("aria-label", "Settings navigation")
    .class("flex-1 space-y-6 overflow-y-auto px-2 pb-2")
    .children(
      settingsGroups.map((group, index) => {
        const groupItems = options.items.filter((item) => item.group === group);

        return h.div
          .key(`settings-group-${group}`)
          .class("space-y-1")
          .children(
            index > 0 &&
              h.p
                .class("px-2 pb-1 text-xs font-medium text-gray-500 dark:text-obsidian-400")
                .children(group),
            groupItems.map((item) =>
              renderSidebarLink(h, {
                active: item.id === options.activeSettingsNav,
                badge: item.badge,
                href: item.href,
                icon: settingsIcons[item.id],
                key: item.id,
                label: item.label,
                onPress: options.onNavigateSettings(item.id),
              }),
            ),
          );
      }),
    );

const renderSidebarInner = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
  brandIdPrefix: string,
  homeNavId: PealNavId,
  onCloseMobileMenu?: M,
) => {
  const newTabHintId = `${brandIdPrefix}-new-tab`;

  return [
    renderSidebarBrandHeader(h, {
      activeWorkspace: options.activeWorkspace,
      brandIdPrefix,
      expiringConnectionsCount: options.expiringConnectionsCount,
      onCloseMobileMenu,
      onNavigateHome: options.onNavigate(homeNavId),
      onOpenCommandPalette: options.onOpenCommandPalette,
      onOpenConnectionsHealth: options.onOpenConnectionsHealth,
    }),
    options.sidebarMode === "settings" &&
      h.div.class("shrink-0 px-2 pt-1 pb-2").children(
        h.a
          .attrs({
            "aria-label": "Back from Settings to the workspace",
            "data-slot": "sidebar-link",
            href: options.backToWorkspaceHref,
          })
          .class(
            "flex h-8 w-full items-center gap-4 rounded-lg px-2 text-sm font-medium text-black transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-white dark:hover:bg-obsidian-900",
          )
          .on(
            "click",
            (event) => (isPlainPrimaryClick(event) ? options.onBackToWorkspace : undefined),
            { preventDefault: true },
          )
          .children(
            PealIcon(h, pealIcons.arrowLeft, "h-[15px] w-[15px] shrink-0"),
            h.span.class("truncate").children("Settings"),
          ),
      ),
    options.sidebarMode === "workspace" &&
      renderWorkspaceSidebarContent(h, {
        activeNav: options.activeNav,
        navItems: options.navItems,
        onNavigate: options.onNavigate,
      }),
    options.sidebarMode === "settings" &&
      renderSettingsSidebarContent(h, {
        activeSettingsNav: options.activeSettingsNav,
        items: options.settingsNavItems,
        onNavigateSettings: options.onNavigateSettings,
      }),
    h.div.class("shrink-0 p-2").children(
      h.div.class("mb-2 border-b border-gray-200 pb-2 dark:border-obsidian-800").children(
        renderExternalLink(h, {
          hintId: newTabHintId,
          href: "https://peal.social/docs",
          label: "Documentation",
        }),
        renderExternalLink(h, {
          hintId: newTabHintId,
          href: "https://github.com/peal-social/peal",
          label: "Source (AGPL-3.0)",
        }),
        h.span.attr("id", newTabHintId).class("sr-only").children("Opens in new tab"),
      ),
      renderWorkspaceMenu(h, {
        activeWorkspace: options.activeWorkspace,
        onClosePopovers: options.onClosePopovers,
        onCreateWorkspace: options.onCreateWorkspace,
        onNavigateSettings: options.onNavigateSettings,
        onSelectWorkspace: options.onSelectWorkspace,
        onSignOut: options.onSignOut,
        onToggleMenu: options.onToggleWorkspaceMenu,
        open: options.workspaceMenuOpen,
        workspaces: options.workspaces,
      }),
    ),
  ];
};

const renderDesktopSidebar = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
  homeNavId: PealNavId,
) =>
  h.aside
    .attr(
      "aria-label",
      options.sidebarMode === "settings" ? "Settings sidebar" : "Workspace sidebar",
    )
    .class(
      cx(
        "hidden w-56 lg:flex lg:h-full lg:shrink-0 lg:flex-col lg:pr-2 select-none",
        options.workspaceMenuOpen ? "lg:z-40" : "lg:z-20",
      ),
    )
    .children(...renderSidebarInner(h, options, "shell-desktop-mark", homeNavId));

/** Ties the top bar's menu button to the drawer, which gives focus back to it on close. */
const mobileDrawerId = "shell-mobile-drawer";

/** Navigation drawer below `lg`: a modal Dialog, so focus moves in, stays in, and returns. */
const renderMobileDrawer = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
  homeNavId: PealNavId,
) =>
  Dialog(h, {
    key: "shell-mobile-drawer",
    onEmit: {
      // Escape or Back with the workspace menu open closes that menu and keeps the drawer.
      RequestedClose: () =>
        options.workspaceMenuOpen ? options.onClosePopovers : options.onToggleMobileMenu,
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    props: { id: mobileDrawerId, modal: true, open: options.mobileMenuOpen },
    view: (dialog) =>
      dialog
        .portal(h.div)
        ?.children(
          dialog.backdrop(
            h.div.class("fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] lg:hidden"),
          ),
          dialog
            .popup(
              h.div
                .attr("aria-label", "Mobile navigation")
                .class(
                  "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[84vw] flex-col border-r border-gray-200 bg-gray-100 shadow-xl focus:outline-none lg:hidden dark:border-obsidian-800 dark:bg-obsidian-950",
                ),
            )
            .children(
              options.workspaceMenuOpen &&
                h.div
                  .attrs({ "aria-hidden": "true" })
                  .class("fixed inset-0 z-40 bg-transparent")
                  .on("click", options.onClosePopovers),
              ...renderSidebarInner(
                h,
                options,
                "shell-drawer-mark",
                homeNavId,
                options.onToggleMobileMenu,
              ),
            ),
        ) ?? h.text(""),
  });

const renderMobileTopBar = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
  expiring: number,
) =>
  h.div
    .class(
      "sticky top-0 z-20 flex h-14 w-full shrink-0 items-center justify-between gap-2 bg-gray-50 px-4 lg:hidden dark:bg-obsidian-900",
    )
    .children(
      h.div
        .class("flex min-w-0 flex-1 items-center gap-2.5")
        .children(PealMarkSvg(h, { idPrefix: "shell-mobile-mark", size: 28 })),
      h.div.class("flex shrink-0 items-center gap-1").children(
        expiring > 0 &&
          options.onOpenConnectionsHealth !== undefined &&
          h.button
            .attrs({
              "aria-label": connectionAlertsLabel(expiring),
              "data-slot": "icon-button",
              type: "button",
            })
            .class(
              "relative inline-flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-300 dark:hover:bg-obsidian-800 cursor-pointer",
            )
            .on("click", options.onOpenConnectionsHealth)
            .children(
              h.span
                .attr("aria-hidden", "true")
                .class("relative inline-flex")
                .children(
                  PealIcon(h, pealIcons.bell, "h-4 w-4"),
                  h.span.class(
                    "absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-gray-50 dark:ring-obsidian-900",
                  ),
                ),
            ),
        options.onOpenCommandPalette !== undefined &&
          h.button
            .attrs({
              "aria-label": "Search",
              "data-slot": "icon-button",
              type: "button",
            })
            .class(
              "inline-flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-300 dark:hover:bg-obsidian-800 cursor-pointer",
            )
            .on("click", options.onOpenCommandPalette)
            .children(PealIcon(h, pealIcons.search, "h-4 w-4")),
        DialogTrigger(h, {
          onPress: options.onToggleMobileMenu,
          props: { open: options.mobileMenuOpen, popupId: mobileDrawerId },
        })
          .attrs({
            "aria-label": "Open navigation menu",
            "data-slot": "icon-button",
            type: "button",
          })
          .class(
            "inline-flex h-9 w-9 items-center justify-center rounded-full text-gray-700 hover:bg-gray-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-200 dark:hover:bg-obsidian-800 cursor-pointer",
          )
          .children(PealIcon(h, pealIcons.panelLeft, "h-4.5 w-4.5")),
      ),
    );

const renderMainCanvas = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
) => {
  const hasHeaderActions =
    options.headerActions !== undefined && options.headerActions.some((action) => Boolean(action));

  // From `lg` the canvas scrolls, not the window: a key per page starts each one at its top.
  return h.main
    .key(`shell-canvas-${options.activeSettingsNav ?? options.activeNav}-${options.pageTitle}`)
    .class(
      "relative flex min-h-0 min-w-0 flex-1 flex-col items-center bg-white lg:overflow-y-auto lg:rounded-2xl lg:border lg:border-gray-200 lg:shadow-xs dark:bg-obsidian-900 dark:lg:border-obsidian-800",
    )
    .children(
      h.div
        .class(
          cx(
            "flex w-full flex-1 flex-col gap-8 px-4 pt-8 pb-20 sm:pb-8 md:px-8",
            options.narrow === true ? "max-w-208" : "max-w-7xl",
          ),
        )
        .children(
          h.header
            .class("flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-3")
            .children(
              h.h1
                .class("min-w-0 text-2xl font-medium text-balance text-gray-950 dark:text-white")
                .children(options.pageTitle),
              hasHeaderActions &&
                options.headerActions !== undefined &&
                h.div.class("flex flex-wrap items-center gap-2").children(options.headerActions),
            ),
          h.div.class("flex min-w-0 flex-1 flex-col gap-6").children(options.children),
        ),
    );
};

/**
 * Dashboard shell: a gray frame, a 224px sidebar, and the page on a rounded white canvas.
 * Below `lg` the sidebar moves into a drawer behind a top bar.
 */
export const AppShell = <M, C extends View.Children<M> = [], A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
) => {
  const expiring = options.expiringConnectionsCount ?? 0;
  const homeNavId: PealNavId = options.navItems.some((item) => item.id === "overview")
    ? "overview"
    : "publish";

  return h.div
    .class(
      "relative flex min-h-screen w-full flex-col bg-white text-foreground md:bg-gray-100 lg:h-screen lg:flex-row lg:overflow-hidden lg:p-2 dark:bg-obsidian-950",
    )
    .children(
      options.workspaceMenuOpen &&
        h.div
          .attrs({ "aria-hidden": "true" })
          .class("fixed inset-0 z-30 bg-transparent")
          .on("click", options.onClosePopovers),
      renderDesktopSidebar(h, options, homeNavId),
      renderMobileDrawer(h, options, homeNavId),
      renderMobileTopBar(h, options, expiring),
      renderMainCanvas(h, options),
    );
};
