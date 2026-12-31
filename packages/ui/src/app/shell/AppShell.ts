import * as Array from "effect/Array";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog, DialogTrigger } from "effect/ui/kit";
import { cx } from "../../tokens/cx.ts";
import type { PealIconNode } from "../PealIcon.ts";
import { pealIcon, pealIcons } from "../PealIcon.ts";
import { pealKbd } from "../PealKbd.ts";
import { pealMarkSvg } from "../PealMarkSvg.ts";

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

const renderDashedDivider = <M>(h: Html.H<M>) =>
  h.div.class("shrink-0 px-3").children(h.div.class("ui-dashed-divider"));

/** Navigation link item with a compact elevated active pill. */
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
        "group relative flex h-7 scroll-my-2 items-center gap-x-2 rounded-md px-2 txt-compact-small-plus transition-fg",
        "focus-visible:outline-none focus-visible:shadow-borders-focus",
        options.active
          ? "bg-ui-bg-base text-ui-fg-base shadow-elevation-card-rest"
          : "text-ui-fg-subtle hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base",
      ),
    )
    .on("click", (event) => (isPlainPrimaryClick(event) ? options.onPress : undefined), {
      preventDefault: true,
    })
    .children(
      pealIcon(
        h,
        options.icon,
        cx("size-[15px] shrink-0", options.active ? "text-ui-fg-base" : "text-ui-fg-muted"),
      ),
      h.span.class("min-w-0 flex-1 truncate").children(options.label),
      options.badge !== undefined &&
        h.span.class("txt-compact-xsmall tabular-nums text-ui-fg-muted").children(options.badge),
    );

const connectionAlertsLabel = (count: number): string =>
  count === 1 ? "1 connection alert" : `${String(count)} connection alerts`;

const makeSidebarMenuContainer = <M>(
  h: Html.H<M>,
  options: { readonly onClosePopovers: M; readonly open: boolean },
) =>
  options.open
    ? h.div
        .class("relative min-w-0 flex-1")
        .on("keydown", ({ key }) => (key === "Escape" ? options.onClosePopovers : undefined), {
          preventDefault: true,
        })
    : h.div.class("relative min-w-0 flex-1");

const menuItemClass =
  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left txt-compact-small text-ui-fg-base transition-fg hover:bg-ui-bg-component-hover focus-visible:outline-none focus-visible:shadow-borders-focus pointer-coarse:min-h-11";

const renderMenuItem = <M>(
  h: Html.H<M>,
  options: { readonly label: string; readonly onPress: M },
) =>
  h.button
    .key(`menu-${options.label}`)
    .attrs({ role: "menuitem", type: "button" })
    .class(menuItemClass)
    .on("click", options.onPress)
    .children(options.label);

const renderWorkspaceAvatar = <M>(h: Html.H<M>, workspace: WorkspaceOption) =>
  h.span
    .attr("aria-hidden", "true")
    .class(
      "flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-ui-bg-base p-0.5 shadow-borders-base",
    )
    .children(
      h.span
        .class(
          cx(
            "flex h-5 w-5 items-center justify-center rounded-[4px] txt-compact-xsmall-plus text-white",
            workspace.logoColor,
          ),
        )
        .children(workspace.logoInitials.slice(0, 1)),
    );

const renderDrawerCloseButton = <M>(h: Html.H<M>, onCloseMobileMenu: M) =>
  h.button
    .attrs({
      "aria-label": "Close navigation",
      "data-slot": "dialog-close",
      type: "button",
    })
    .class(
      "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-ui-fg-subtle transition-fg hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-borders-focus",
    )
    .on("click", onCloseMobileMenu)
    .children(pealIcon(h, pealIcons.x, "size-[15px]"));

/** Top sticky workspace switcher with downward flyout menu. */
const renderWorkspaceSwitcher = <M>(
  h: Html.H<M>,
  options: {
    readonly activeWorkspace: WorkspaceOption;
    readonly onCloseMobileMenu?: M | undefined;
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
  h.div.class("flex shrink-0 items-center gap-x-1.5 p-3").children(
    makeSidebarMenuContainer(h, {
      onClosePopovers: options.onClosePopovers,
      open: options.open,
    }).children(
      h.button
        .attrs({
          "aria-expanded": options.open ? "true" : "false",
          "aria-haspopup": "menu",
          "data-slot": "sidebar-link",
          type: "button",
        })
        .class(
          "grid w-full cursor-pointer grid-cols-[24px_1fr_15px] items-center gap-x-2.5 rounded-md bg-ui-bg-subtle p-1 pr-2 text-left transition-fg hover:bg-ui-bg-subtle-hover focus-visible:outline-none focus-visible:shadow-borders-focus",
        )
        .on("click", options.onToggleMenu)
        .children(
          renderWorkspaceAvatar(h, options.activeWorkspace),
          h.span
            .class("txt-compact-small-plus truncate text-ui-fg-base")
            .children(options.activeWorkspace.name),
          pealIcon(h, pealIcons.chevronDown, "h-3.5 w-3.5 text-ui-fg-muted"),
        ),
      options.open &&
        h.div
          .attrs({
            "aria-label": "Workspaces and account",
            "data-viewport-cap": "popover-scroll",
            role: "menu",
          })
          .class(
            "motion-menu absolute top-full left-0 z-50 mt-1.5 w-full min-w-52 rounded-lg bg-ui-bg-component p-1 shadow-elevation-flyout",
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
            h.div.attr("role", "separator").class("-mx-1 my-1 h-px bg-ui-border-base"),
            renderMenuItem(h, { label: "New workspace", onPress: options.onCreateWorkspace }),
            renderMenuItem(h, {
              label: "Account settings",
              onPress: options.onNavigateSettings("accountGeneral"),
            }),
            renderMenuItem(h, { label: "Log out", onPress: options.onSignOut }),
          ),
    ),
    options.onCloseMobileMenu !== undefined &&
      renderDrawerCloseButton(h, options.onCloseMobileMenu),
  );

const renderSettingsBackHeader = <M>(
  h: Html.H<M>,
  options: {
    readonly backToWorkspaceHref: string;
    readonly onBackToWorkspace: M;
    readonly onCloseMobileMenu?: M | undefined;
  },
) =>
  h.div.class("flex shrink-0 items-center gap-x-1.5 p-3").children(
    h.a
      .attrs({
        "aria-label": "Back from Settings to the workspace",
        "data-slot": "sidebar-link",
        href: options.backToWorkspaceHref,
      })
      .class(
        "flex h-7 min-w-0 flex-1 items-center gap-x-2 rounded-md px-2 txt-compact-small-plus text-ui-fg-base transition-fg hover:bg-ui-bg-subtle-hover focus-visible:outline-none focus-visible:shadow-borders-focus",
      )
      .on(
        "click",
        (event) => (isPlainPrimaryClick(event) ? options.onBackToWorkspace : undefined),
        { preventDefault: true },
      )
      .children(
        pealIcon(h, pealIcons.arrowLeft, "size-[15px] shrink-0 text-ui-fg-subtle"),
        h.span.class("truncate").children("Settings"),
      ),
    options.onCloseMobileMenu !== undefined &&
      renderDrawerCloseButton(h, options.onCloseMobileMenu),
  );

const externalLinkClass =
  "flex h-7 items-center gap-x-2 rounded-md px-2 txt-compact-small text-ui-fg-subtle transition-fg hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-borders-focus";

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
      pealIcon(h, pealIcons.arrowUpRight, "size-[15px] shrink-0 text-ui-fg-muted"),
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
    .class("flex-1 space-y-0.5 overflow-y-auto px-3 py-2")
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
) => {
  const populatedGroups = settingsGroups.flatMap((group) => {
    const items = options.items.filter((item) => item.group === group);

    return Array.isReadonlyArrayNonEmpty(items) ? [{ group, items }] : [];
  });

  return h.nav
    .attr("aria-label", "Settings navigation")
    .class("flex-1 overflow-y-auto py-1")
    .children(
      populatedGroups.map(({ group, items }, index) =>
        h.div.key(`settings-group-${group}`).children(
          index > 0 && renderDashedDivider(h),
          h.div.class("space-y-0.5 px-3 py-2").children(
            h.p.class("px-2 pb-1 txt-compact-xsmall-plus text-ui-fg-muted").children(group),
            items.map((item) =>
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
          ),
        ),
      ),
    );
};

const renderSidebarInner = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: {
    readonly brandIdPrefix: string;
    readonly homeNavId: PealNavId;
    readonly onCloseMobileMenu?: M | undefined;
    readonly shell: AppShellOptions<M, C, A>;
  },
) => {
  const { shell } = options;
  const newTabHintId = `${options.brandIdPrefix}-new-tab`;

  return [
    shell.sidebarMode === "workspace" &&
      renderWorkspaceSwitcher(h, {
        activeWorkspace: shell.activeWorkspace,
        onCloseMobileMenu: options.onCloseMobileMenu,
        onClosePopovers: shell.onClosePopovers,
        onCreateWorkspace: shell.onCreateWorkspace,
        onNavigateSettings: shell.onNavigateSettings,
        onSelectWorkspace: shell.onSelectWorkspace,
        onSignOut: shell.onSignOut,
        onToggleMenu: shell.onToggleWorkspaceMenu,
        open: shell.workspaceMenuOpen,
        workspaces: shell.workspaces,
      }),
    shell.sidebarMode === "settings" &&
      renderSettingsBackHeader(h, {
        backToWorkspaceHref: shell.backToWorkspaceHref,
        onBackToWorkspace: shell.onBackToWorkspace,
        onCloseMobileMenu: options.onCloseMobileMenu,
      }),
    renderDashedDivider(h),
    shell.sidebarMode === "workspace" &&
      shell.onOpenCommandPalette !== undefined &&
      h.div.class("shrink-0 px-3 pt-3 pb-1").children(
        h.button
          .attrs({
            "aria-keyshortcuts": "Meta+K Control+K",
            "data-slot": "sidebar-link",
            title: "Search (⌘K)",
            type: "button",
          })
          .class(
            "flex h-7 w-full cursor-pointer items-center gap-x-2 rounded-md px-2 txt-compact-small-plus text-ui-fg-subtle transition-fg hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-borders-focus",
          )
          .on("click", shell.onOpenCommandPalette)
          .children(
            pealIcon(h, pealIcons.search, "size-[15px] shrink-0 text-ui-fg-muted"),
            h.span.class("min-w-0 flex-1 truncate text-left").children("Search"),
            pealKbd(h, { keys: "⌘K" }),
          ),
      ),
    shell.sidebarMode === "workspace" &&
      renderWorkspaceSidebarContent(h, {
        activeNav: shell.activeNav,
        navItems: shell.navItems,
        onNavigate: shell.onNavigate,
      }),
    shell.sidebarMode === "settings" &&
      renderSettingsSidebarContent(h, {
        activeSettingsNav: shell.activeSettingsNav,
        items: shell.settingsNavItems,
        onNavigateSettings: shell.onNavigateSettings,
      }),
    h.div.class("shrink-0 bg-ui-bg-subtle").children(
      renderDashedDivider(h),
      h.div.class("space-y-1 p-3").children(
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
        h.button
          .attrs({
            "aria-label": "Peal home",
            "data-slot": "sidebar-link",
            type: "button",
          })
          .class(
            "flex h-7 w-full cursor-pointer items-center gap-x-2 rounded-md px-2 text-left transition-fg hover:bg-ui-bg-subtle-hover focus-visible:outline-none focus-visible:shadow-borders-focus",
          )
          .on("click", shell.onNavigate(options.homeNavId))
          .children(
            pealMarkSvg(h, { idPrefix: options.brandIdPrefix, size: 18 }),
            h.span.class("txt-compact-xsmall-plus text-ui-fg-muted").children("Peal"),
          ),
      ),
    ),
  ];
};

const renderDesktopSidebar = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: { readonly homeNavId: PealNavId; readonly shell: AppShellOptions<M, C, A> },
) =>
  h.aside
    .attr(
      "aria-label",
      options.shell.sidebarMode === "settings" ? "Settings sidebar" : "Workspace sidebar",
    )
    .class(
      cx(
        "hidden w-[220px] shrink-0 border-r border-ui-border-base bg-ui-bg-subtle select-none lg:flex lg:h-full lg:flex-col",
        options.shell.workspaceMenuOpen ? "lg:z-40" : "lg:z-20",
      ),
    )
    .children(
      ...renderSidebarInner(h, {
        brandIdPrefix: "shell-desktop-mark",
        homeNavId: options.homeNavId,
        shell: options.shell,
      }),
    );

/** Ties the topbar's menu button to the drawer, which gives focus back to it on close. */
const mobileDrawerId = "shell-mobile-drawer";

/** Navigation drawer below `lg`: a modal Dialog, so focus moves in, stays in, and returns. */
const renderMobileDrawer = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: { readonly homeNavId: PealNavId; readonly shell: AppShellOptions<M, C, A> },
) => {
  const { shell } = options;

  return Dialog(h, {
    key: "shell-mobile-drawer",
    onEmit: {
      // Escape or Back with the workspace menu open closes that menu and keeps the drawer.
      RequestedClose: () =>
        shell.workspaceMenuOpen ? shell.onClosePopovers : shell.onToggleMobileMenu,
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    props: { id: mobileDrawerId, modal: true, open: shell.mobileMenuOpen },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog.backdrop(
          h.div.class("motion-backdrop fixed inset-0 z-40 bg-ui-bg-overlay lg:hidden"),
        ),
        dialog
          .popup(
            h.div
              .attrs({
                "aria-label": "Mobile navigation",
                "data-viewport-cap": "drawer-panel",
              })
              .class(
                "motion-drawer-left fixed inset-y-2 left-2 z-50 flex w-76 max-w-[304px] flex-col overflow-hidden rounded-lg border border-ui-border-base bg-ui-bg-subtle shadow-elevation-modal focus:outline-none lg:hidden",
              ),
          )
          .children(
            shell.workspaceMenuOpen &&
              h.div
                .attrs({ "aria-hidden": "true" })
                .class("fixed inset-0 z-40 bg-transparent")
                .on("click", shell.onClosePopovers),
            ...renderSidebarInner(h, {
              brandIdPrefix: "shell-drawer-mark",
              homeNavId: options.homeNavId,
              onCloseMobileMenu: shell.onToggleMobileMenu,
              shell,
            }),
          ),
      ) ?? h.text(""),
  });
};

const renderTopBar = <M, C extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  options: { readonly expiring: number; readonly shell: AppShellOptions<M, C, A> },
) => {
  const { expiring, shell } = options;
  const contextParent = shell.sidebarMode === "settings" ? "Settings" : shell.activeWorkspace.name;

  return h.div
    .class(
      "flex h-[52px] w-full shrink-0 items-center justify-between gap-3 border-b border-ui-border-base bg-ui-bg-subtle px-4 lg:px-6",
    )
    .children(
      h.div.class("flex min-w-0 items-center gap-x-2").children(
        DialogTrigger(h, {
          onPress: shell.onToggleMobileMenu,
          props: { open: shell.mobileMenuOpen, popupId: mobileDrawerId },
        })
          .attrs({
            "aria-label": "Open navigation menu",
            "data-slot": "icon-button",
            type: "button",
          })
          .class(
            "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-ui-fg-subtle transition-fg hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-borders-focus lg:hidden",
          )
          .children(pealIcon(h, pealIcons.panelLeft, "size-[15px]")),
        h.span
          .class("inline-flex shrink-0 items-center lg:hidden")
          .children(pealMarkSvg(h, { idPrefix: "shell-mobile-mark", size: 20 })),
        h.div
          .class("flex min-w-0 items-center gap-x-1.5 txt-compact-small-plus text-ui-fg-muted")
          .children(
            // On a phone the page's own title is right below.
            h.span.class("truncate").children(contextParent),
            pealIcon(
              h,
              pealIcons.chevronRight,
              "hidden size-3.5 shrink-0 text-ui-fg-disabled sm:inline-block",
            ),
            h.span.class("hidden truncate text-ui-fg-base sm:inline").children(shell.pageTitle),
          ),
      ),
      h.div.class("flex shrink-0 items-center gap-1.5").children(
        expiring > 0 &&
          shell.onOpenConnectionsHealth !== undefined &&
          h.button
            .attrs({
              "aria-label": connectionAlertsLabel(expiring),
              "data-slot": "icon-button",
              type: "button",
            })
            .class(
              "relative inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ui-fg-subtle transition-fg hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-borders-focus",
            )
            .on("click", shell.onOpenConnectionsHealth)
            .children(
              h.span
                .attr("aria-hidden", "true")
                .class("relative inline-flex")
                .children(
                  pealIcon(h, pealIcons.bell, "size-[15px]"),
                  h.span.class(
                    "absolute -top-1 -right-1 h-3 w-3 rounded-full border-2 border-ui-bg-subtle bg-ui-tag-orange-icon",
                  ),
                ),
            ),
        shell.onOpenCommandPalette !== undefined &&
          h.button
            .attrs({
              "aria-label": "Search",
              "data-slot": "icon-button",
              type: "button",
            })
            .class(
              "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ui-fg-subtle transition-fg hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-borders-focus lg:hidden",
            )
            .on("click", shell.onOpenCommandPalette)
            .children(pealIcon(h, pealIcons.search, "size-[15px]")),
      ),
    );
};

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
      "relative flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-y-auto bg-ui-bg-subtle",
    )
    .children(
      h.div
        .class(
          cx(
            "flex w-full flex-1 flex-col gap-y-4 px-4 py-4 pb-20 sm:pb-6 lg:px-6",
            options.narrow === true ? "max-w-[820px]" : "max-w-[1440px]",
          ),
        )
        .children(
          h.header
            .class("flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2")
            .children(
              h.h1
                .class("h1-core min-w-0 text-balance text-ui-fg-base focus:outline-none")
                .children(options.pageTitle),
              hasHeaderActions &&
                options.headerActions !== undefined &&
                h.div.class("flex flex-wrap items-center gap-2").children(options.headerActions),
            ),
          h.div.class("flex min-w-0 flex-1 flex-col gap-y-3").children(options.children),
        ),
    );
};

/**
 * Dashboard shell in two panes: a 220px subtle sidebar
 * separated by a hairline border from the unified topbar and scrolling canvas.
 * Below `lg` the sidebar moves into a floating modal drawer behind the topbar trigger.
 */
export const appShell = <M, C extends View.Children<M> = [], A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
) => {
  const expiring = options.expiringConnectionsCount ?? 0;
  const homeNavId: PealNavId = options.navItems.some((item) => item.id === "overview")
    ? "overview"
    : "publish";

  return h.div
    .class(
      "relative flex min-h-screen w-full flex-col bg-ui-bg-subtle text-ui-fg-base lg:h-screen lg:flex-row lg:overflow-hidden",
    )
    .children(
      options.workspaceMenuOpen &&
        h.div
          .attrs({ "aria-hidden": "true" })
          .class("fixed inset-0 z-30 bg-transparent")
          .on("click", options.onClosePopovers),
      renderDesktopSidebar(h, { homeNavId, shell: options }),
      renderMobileDrawer(h, { homeNavId, shell: options }),
      h.div
        .class("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden")
        .children(renderTopBar(h, { expiring, shell: options }), renderMainCanvas(h, options)),
    );
};
