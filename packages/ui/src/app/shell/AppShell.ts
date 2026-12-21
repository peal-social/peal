import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../../tokens/cx.ts";
import type { PealIconNode } from "../PealIcon.ts";
import { PealIcon, pealIcons } from "../PealIcon.ts";
import { PealKbd } from "../PealKbd.ts";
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
  readonly memberCount?: number | undefined;
  readonly name: string;
  readonly planLabel: string;
  readonly planName?: string | undefined;
  readonly slug: string;
}

export interface ShellUserProfile {
  readonly avatarInitials: string;
  readonly email: string;
  readonly mfaEnabled?: boolean | undefined;
  readonly name: string;
}

export interface AppShellOptions<
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
  X extends View.Children<M> = [],
> {
  readonly activeNav: PealNavId;
  readonly activeSettingsNav?: PealSettingsNavId | undefined;
  readonly activeWorkspace: WorkspaceOption;
  readonly backToWorkspaceHref: string;
  readonly children: C;
  readonly contextView?: X | undefined;
  readonly expiringConnectionsCount?: number | undefined;
  readonly headerActions?: A;
  readonly mobileMenuOpen: boolean;
  readonly navItems: readonly PealNavItem[];
  readonly onBackToWorkspace: M;
  readonly onClosePopovers: M;
  readonly onCreateWorkspace: M;
  readonly onInviteMembers?: M | undefined;
  readonly onNavigate: (id: PealNavId) => M;
  readonly onNavigateSettings: (id: PealSettingsNavId) => M;
  readonly onOpenCommandPalette?: M | undefined;
  readonly onOpenConnectionsHealth?: M | undefined;
  readonly onSelectWorkspace: (workspaceId: string) => M;
  readonly onSignOut: M;
  readonly onToggleMobileMenu: M;
  readonly onToggleUserMenu: M;
  readonly onToggleWorkspaceMenu: M;
  readonly pageTitle: string;
  readonly settingsNavItems: readonly PealSettingsNavItem[];
  readonly sidebarMode: "workspace" | "settings";
  readonly user: ShellUserProfile;
  readonly userMenuOpen: boolean;
  readonly wide?: boolean | undefined;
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

const primaryIds = new Set<PealNavId>(["overview", "publish", "media"]);
const insightsIds = new Set<PealNavId>(["analytics", "ads"]);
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
        "group relative flex h-9 items-center gap-3 rounded-lg border px-2.5 text-sm font-medium transition-colors duration-75",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25",
        options.active
          ? "border-gray-200 bg-white text-black shadow-xs dark:border-obsidian-800 dark:bg-obsidian-900 dark:text-white"
          : "border-transparent text-gray-500 hover:text-black dark:text-obsidian-400 dark:hover:text-obsidian-100",
      ),
    )
    .on("click", (event) => (isPlainPrimaryClick(event) ? options.onPress : undefined), {
      preventDefault: true,
    })
    .children(
      PealIcon(
        h,
        options.icon,
        cx(
          "h-4 w-4 shrink-0",
          options.active
            ? "text-blue-500 dark:text-blue-400"
            : "text-gray-400 group-hover:text-gray-900 dark:text-obsidian-500 dark:group-hover:text-obsidian-100",
        ),
      ),
      h.span.class("min-w-0 flex-1 truncate").children(options.label),
      options.badge !== undefined &&
        h.span
          .class(
            cx(
              "text-[11px] font-medium tabular-nums",
              options.badge === "!"
                ? "text-amber-600 dark:text-amber-400"
                : "text-gray-400 dark:text-obsidian-500",
            ),
          )
          .children(options.badge),
    );

/** Sidebar top brand header with logo + quick health bell + OmniSearch trigger. */
const renderSidebarBrandHeader = <M>(
  h: Html.H<M>,
  options: {
    readonly activeWorkspace: WorkspaceOption;
    readonly expiringConnectionsCount?: number | undefined;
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
          "inline-flex items-center gap-2 rounded-lg px-1 py-0.5 text-left transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 cursor-pointer",
        )
        .on("click", options.onNavigateHome)
        .children(
          PealMarkSvg(h, { size: 22 }),
          h.span
            .class("text-[15px] font-semibold tracking-[-0.02em] text-gray-950 dark:text-white")
            .children("Peal"),
        ),
      h.div.class("flex items-center gap-1").children(
        options.onOpenConnectionsHealth !== undefined &&
          h.button
            .attrs({
              "aria-label":
                expiring > 0 ? `${String(expiring)} connection alerts` : "Connection health",
              "data-slot": "icon-button",
              type: "button",
            })
            .class(
              "relative inline-flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200/70 hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 dark:text-obsidian-400 dark:hover:bg-obsidian-800 dark:hover:text-white cursor-pointer",
            )
            .on("click", options.onOpenConnectionsHealth)
            .children(
              PealIcon(h, pealIcons.bell, "h-4 w-4"),
              expiring > 0 &&
                h.span
                  .attr("aria-hidden", "true")
                  .class(
                    "absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-gray-100 dark:ring-obsidian-950",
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
              "inline-flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200/70 hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 dark:text-obsidian-400 dark:hover:bg-obsidian-800 dark:hover:text-white cursor-pointer",
            )
            .on("click", options.onOpenCommandPalette)
            .children(PealIcon(h, pealIcons.search, "h-4 w-4")),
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

const renderMenuLogoutFooter = <M>(h: Html.H<M>, onSignOut: M) =>
  h.div.class("border-t border-gray-200 p-1.5 dark:border-obsidian-800").children(
    h.button
      .attrs({ role: "menuitem", type: "button" })
      .class(
        "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-50 hover:text-black dark:text-obsidian-200 dark:hover:bg-obsidian-800 cursor-pointer",
      )
      .on("click", onSignOut)
      .children(PealIcon(h, pealIcons.logOut, "h-4 w-4 shrink-0 text-gray-400"), "Log out"),
  );

/** Sidebar bottom Organization / Workspace switcher dropdown. */
const renderWorkspaceSwitcher = <M>(
  h: Html.H<M>,
  options: {
    readonly activeWorkspace: WorkspaceOption;
    readonly onClosePopovers: M;
    readonly onCreateWorkspace: M;
    readonly onInviteMembers?: M | undefined;
    readonly onNavigateSettings: (id: PealSettingsNavId) => M;
    readonly onSelectWorkspace: (workspaceId: string) => M;
    readonly onSignOut: M;
    readonly onToggleWorkspaceMenu: M;
    readonly open: boolean;
    readonly workspaces: readonly WorkspaceOption[];
  },
) => {
  const planSummary = options.activeWorkspace.planName ?? options.activeWorkspace.planLabel;
  const memberCount = options.activeWorkspace.memberCount;
  const memberSubtitle =
    memberCount !== undefined
      ? `${planSummary} · ${String(memberCount)} ${memberCount === 1 ? "Member" : "Members"}`
      : planSummary;

  const root = makeSidebarMenuContainer(h, options.open, options.onClosePopovers);

  return root.children(
    h.button
      .attrs({
        "aria-expanded": options.open ? "true" : "false",
        "aria-haspopup": "menu",
        type: "button",
      })
      .class(
        cx(
          "group flex h-10 w-full items-center gap-2.5 rounded-xl px-2 text-left transition-colors hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 dark:hover:bg-obsidian-900 cursor-pointer",
          options.open && "bg-white shadow-xs dark:bg-obsidian-900",
        ),
      )
      .on("click", options.onToggleWorkspaceMenu)
      .children(
        h.span
          .class(
            cx(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white ring-1 ring-black/10 dark:ring-white/15",
              options.activeWorkspace.logoColor,
            ),
          )
          .children(options.activeWorkspace.logoInitials),
        h.div
          .class("min-w-0 flex-1 leading-tight")
          .children(
            h.p
              .class("truncate text-sm font-medium text-gray-900 dark:text-white")
              .children(options.activeWorkspace.name),
          ),
        PealIcon(
          h,
          pealIcons.chevronsUpDown,
          "h-3.5 w-3.5 shrink-0 text-gray-400 dark:text-obsidian-400",
        ),
      ),
    options.open &&
      h.div
        .attrs({ "aria-label": "Workspaces", role: "menu" })
        .class(
          "absolute bottom-full left-0 z-50 mb-2 w-[264px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/70",
        )
        .children(
          h.div.class("p-3.5").children(
            h.div
              .class("flex items-center gap-3")
              .children(
                h.span
                  .class(
                    cx(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ring-1 ring-black/10 dark:ring-white/15",
                      options.activeWorkspace.logoColor,
                    ),
                  )
                  .children(options.activeWorkspace.logoInitials),
                h.div
                  .class("min-w-0 flex-1 leading-tight")
                  .children(
                    h.p
                      .class("truncate text-sm font-medium text-gray-950 dark:text-white")
                      .children(options.activeWorkspace.name),
                    h.p
                      .class("mt-0.5 truncate text-xs text-gray-500 dark:text-obsidian-400")
                      .children(memberSubtitle),
                  ),
              ),
            h.div.class("mt-3 flex items-center gap-2").children(
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-gray-200 bg-white px-2.5 text-xs font-medium text-gray-800 transition-colors hover:bg-gray-50 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:hover:bg-obsidian-700 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("general"))
                .children(PealIcon(h, pealIcons.settings, "h-3.5 w-3.5 shrink-0"), "Settings"),
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-gray-200 bg-white px-2.5 text-xs font-medium text-gray-800 transition-colors hover:bg-gray-50 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:hover:bg-obsidian-700 cursor-pointer",
                )
                .on("click", options.onInviteMembers ?? options.onNavigateSettings("members"))
                .children(
                  PealIcon(h, pealIcons.userPlus, "h-3.5 w-3.5 shrink-0"),
                  "Invite members",
                ),
            ),
          ),
          h.div.class("border-t border-gray-200 p-2 dark:border-obsidian-800").children(
            h.p
              .class("px-2 pt-1 pb-1.5 text-xs font-medium text-gray-400 dark:text-obsidian-500")
              .children("Workspaces"),
            h.div.class("space-y-0.5").children(
              options.workspaces.map((ws) => {
                const isCurrent = ws.id === options.activeWorkspace.id;

                return h.button
                  .key(`switcher-${ws.id}`)
                  .attrs({ role: "menuitem", type: "button" })
                  .class(
                    cx(
                      "flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-sm transition-colors cursor-pointer",
                      isCurrent
                        ? "bg-gray-100 font-medium text-black dark:bg-obsidian-800 dark:text-white"
                        : "text-gray-700 hover:bg-gray-50 hover:text-black dark:text-obsidian-200 dark:hover:bg-obsidian-800",
                    ),
                  )
                  .on("click", options.onSelectWorkspace(ws.id))
                  .children(
                    h.span
                      .class(
                        cx(
                          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white",
                          ws.logoColor,
                        ),
                      )
                      .children(ws.logoInitials),
                    h.span.class("min-w-0 flex-1 truncate").children(ws.name),
                    isCurrent && PealIcon(h, pealIcons.check, "h-4 w-4 shrink-0 text-blue-500"),
                  );
              }),
            ),
            h.button
              .attrs({ role: "menuitem", type: "button" })
              .class(
                "mt-1 flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 hover:text-black dark:text-obsidian-200 dark:hover:bg-obsidian-800 cursor-pointer",
              )
              .on("click", options.onCreateWorkspace)
              .children(
                h.span
                  .attr("aria-hidden", "true")
                  .class("inline-flex h-6 w-6 shrink-0 items-center justify-center text-gray-400")
                  .children(PealIcon(h, pealIcons.plus, "h-4 w-4 shrink-0")),
                "Create workspace",
              ),
          ),
          renderMenuLogoutFooter(h, options.onSignOut),
        ),
  );
};

/** Compact Account trigger & popover in sidebar footer. */
const renderNavUser = <M>(
  h: Html.H<M>,
  options: {
    readonly onClosePopovers: M;
    readonly onNavigateSettings: (id: PealSettingsNavId) => M;
    readonly onSignOut: M;
    readonly onToggleUserMenu: M;
    readonly open: boolean;
    readonly user: ShellUserProfile;
  },
) => {
  const mfaOn = options.user.mfaEnabled === true;
  const root = makeSidebarMenuContainer(h, options.open, options.onClosePopovers);

  return root.children(
    h.button
      .attrs({
        "aria-expanded": options.open ? "true" : "false",
        "aria-haspopup": "menu",
        type: "button",
      })
      .class(
        cx(
          "group flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 dark:hover:bg-obsidian-900 cursor-pointer",
          options.open && "bg-white shadow-xs dark:bg-obsidian-900",
        ),
      )
      .on("click", options.onToggleUserMenu)
      .children(
        h.span
          .class("relative inline-flex shrink-0")
          .children(
            h.span
              .attr("aria-hidden", "true")
              .class(
                "flex h-6 w-6 items-center justify-center rounded-full bg-gray-900 text-[10px] font-semibold text-white dark:bg-white dark:text-black",
              )
              .children(options.user.avatarInitials),
            !mfaOn &&
              h.span
                .attr("aria-hidden", "true")
                .class(
                  "absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-blue-500 ring-2 ring-gray-100 dark:ring-obsidian-950",
                ),
          ),
        h.div
          .class("min-w-0 flex-1 leading-tight")
          .children(
            h.p
              .class("truncate text-xs font-medium text-gray-800 dark:text-obsidian-100")
              .children(options.user.name),
            h.p
              .class("truncate text-[11px] text-gray-500 dark:text-obsidian-400")
              .children(options.user.email),
          ),
        PealIcon(
          h,
          pealIcons.chevronsUpDown,
          "h-3.5 w-3.5 shrink-0 text-gray-400 dark:text-obsidian-500",
        ),
      ),
    options.open &&
      h.div
        .attrs({ "aria-label": "Account menu", role: "menu" })
        .class(
          "absolute bottom-full left-0 z-50 mb-2 w-[262px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/70",
        )
        .children(
          h.div.class("p-2").children(
            h.p
              .class("px-2 pt-1 pb-1.5 text-xs font-medium text-gray-400 dark:text-obsidian-500")
              .children("User account"),
            h.div.class("flex items-center justify-between gap-2 px-2 py-1.5").children(
              h.div
                .class("flex min-w-0 items-center gap-2.5")
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-900 text-xs font-semibold text-white dark:bg-white dark:text-black",
                    )
                    .children(options.user.avatarInitials),
                  h.div
                    .class("min-w-0 leading-tight")
                    .children(
                      h.p
                        .class("truncate text-sm font-medium text-gray-950 dark:text-white")
                        .children(options.user.name),
                      h.p
                        .class("truncate text-xs text-gray-500 dark:text-obsidian-400")
                        .children(options.user.email),
                    ),
                ),
              h.button
                .attrs({
                  "aria-label": "Account settings",
                  "data-slot": "icon-button",
                  role: "menuitem",
                  title: "Account settings",
                  type: "button",
                })
                .class(
                  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100 hover:text-black dark:hover:bg-obsidian-800 dark:hover:text-white cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountGeneral"))
                .children(PealIcon(h, pealIcons.settings, "h-4 w-4 shrink-0")),
            ),
            h.div.class("mt-1 space-y-0.5").children(
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-50 hover:text-black dark:text-obsidian-200 dark:hover:bg-obsidian-800 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountSecurity"))
                .children(
                  h.span
                    .class("inline-flex items-center gap-2.5")
                    .children(
                      PealIcon(h, pealIcons.shield, "h-4 w-4 shrink-0 text-gray-400"),
                      "Security",
                    ),
                  h.span
                    .class(
                      "inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 dark:bg-obsidian-800 dark:text-obsidian-200",
                    )
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .class(
                          cx("h-1.5 w-1.5 rounded-full", mfaOn ? "bg-emerald-500" : "bg-blue-500"),
                        ),
                      mfaOn ? "MFA on" : "MFA off",
                    ),
                ),
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-50 hover:text-black dark:text-obsidian-200 dark:hover:bg-obsidian-800 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountAppearance"))
                .children(
                  PealIcon(h, pealIcons.sunMoon, "h-4 w-4 shrink-0 text-gray-400"),
                  "Appearance",
                ),
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-50 hover:text-black dark:text-obsidian-200 dark:hover:bg-obsidian-800 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountNotifications"))
                .children(
                  PealIcon(h, pealIcons.bell, "h-4 w-4 shrink-0 text-gray-400"),
                  "Notifications",
                ),
            ),
          ),
          renderMenuLogoutFooter(h, options.onSignOut),
        ),
  );
};

const renderWorkspaceSidebarContent = <M>(
  h: Html.H<M>,
  options: {
    readonly activeNav: PealNavId;
    readonly expiringConnectionsCount?: number | undefined;
    readonly navItems: readonly PealNavItem[];
    readonly onNavigate: (id: PealNavId) => M;
    readonly onOpenConnectionsHealth?: M | undefined;
  },
) => {
  const primary = options.navItems.filter((item) => primaryIds.has(item.id));
  const insights = options.navItems.filter((item) => insightsIds.has(item.id));
  const settingsItem = options.navItems.find((item) => item.id === "settings");
  const expiring = options.expiringConnectionsCount ?? 0;
  const onOpenConnectionsHealth = options.onOpenConnectionsHealth;

  return h.nav
    .attr("aria-label", "Primary navigation")
    .class("flex flex-1 flex-col justify-between gap-4 overflow-y-auto px-2 py-2")
    .children(
      h.div.class("space-y-5").children(
        h.div.class("space-y-0.5").children(
          primary.map((item) =>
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
        ),
        h.div.class("space-y-0.5").children(
          h.p
            .class("px-2.5 pb-1 text-xs font-medium text-gray-400 dark:text-obsidian-500")
            .children("Insights"),
          insights.map((item) =>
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
        ),
      ),

      h.div.class("space-y-1.5 pt-2").children(
        expiring > 0 &&
          onOpenConnectionsHealth !== undefined &&
          h.button
            .attrs({ type: "button" })
            .class(
              "flex w-full items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-left text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100/80 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200 cursor-pointer",
            )
            .on("click", onOpenConnectionsHealth)
            .children(
              h.span
                .class("inline-flex items-center gap-1.5 truncate")
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class("h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"),
                  `${String(expiring)} expiring ${expiring === 1 ? "token" : "tokens"}`,
                ),
              h.span.class("text-[11px] text-amber-700 dark:text-amber-300").children("Fix"),
            ),
        settingsItem !== undefined &&
          renderSidebarLink(h, {
            active: settingsItem.id === options.activeNav,
            badge: expiring > 0 ? undefined : settingsItem.badge,
            href: settingsItem.href,
            icon: navIcons.settings,
            key: "settings",
            label: settingsItem.label,
            onPress: options.onNavigate("settings"),
          }),
        h.a
          .attrs({
            href: "https://peal.social/docs",
            rel: "noopener noreferrer",
            target: "_blank",
          })
          .class(
            "flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm font-medium text-gray-500 transition-colors hover:text-black dark:text-obsidian-400 dark:hover:text-obsidian-100",
          )
          .children(
            PealIcon(
              h,
              pealIcons.arrowUpRight,
              "h-4 w-4 shrink-0 text-gray-400 dark:text-obsidian-500",
            ),
            h.span.class("truncate").children("Documentation"),
          ),
      ),
    );
};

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
    .class("flex-1 space-y-6 overflow-y-auto px-2 py-2")
    .children(
      settingsGroups.map((group) => {
        const groupItems = options.items.filter((item) => item.group === group);

        return h.div
          .key(`settings-group-${group}`)
          .class("space-y-1")
          .children(
            h.p
              .class("px-2.5 pb-1 text-xs font-medium text-gray-400 dark:text-obsidian-500")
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

/**
 * Dashboard shell layout, inset sidebar, and main canvas implemented in pure Effect UI.
 * Outer `bg-gray-100 dark:bg-obsidian-950` frame with `p-2` bezel, clean borderless `232px` left sidebar,
 * rounded-2xl main canvas card (`bg-white dark:bg-obsidian-900 border-gray-200 dark:border-obsidian-800`),
 * and optional right `contextView` panel for live previews / master-detail inspection.
 */
export const AppShell = <
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
  X extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A, X>,
) => {
  const anyPopoverOpen = options.workspaceMenuOpen || options.userMenuOpen;
  const hasContextView = options.contextView !== undefined && options.contextView.length > 0;
  const homeNavId: PealNavId = options.navItems.some((item) => item.id === "overview")
    ? "overview"
    : "publish";

  const renderSidebarInner = () => [
    renderSidebarBrandHeader(h, {
      activeWorkspace: options.activeWorkspace,
      expiringConnectionsCount: options.expiringConnectionsCount,
      onNavigateHome: options.onNavigate(homeNavId),
      onOpenCommandPalette: options.onOpenCommandPalette,
      onOpenConnectionsHealth: options.onOpenConnectionsHealth,
    }),
    options.sidebarMode === "settings" &&
      h.div.class("shrink-0 px-2 pt-1 pb-2").children(
        h.a
          .attrs({ "data-slot": "sidebar-link", href: options.backToWorkspaceHref })
          .class(
            "group flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-sm font-medium text-gray-900 transition-colors hover:bg-white dark:text-white dark:hover:bg-obsidian-900",
          )
          .on(
            "click",
            (event) => (isPlainPrimaryClick(event) ? options.onBackToWorkspace : undefined),
            { preventDefault: true },
          )
          .children(
            PealIcon(h, pealIcons.arrowLeft, "h-4 w-4 shrink-0"),
            h.span.class("truncate").children("Back to workspace"),
          ),
      ),
    options.sidebarMode === "workspace" &&
      renderWorkspaceSidebarContent(h, {
        activeNav: options.activeNav,
        expiringConnectionsCount: options.expiringConnectionsCount,
        navItems: options.navItems,
        onNavigate: options.onNavigate,
        onOpenConnectionsHealth: options.onOpenConnectionsHealth,
      }),
    options.sidebarMode === "settings" &&
      renderSettingsSidebarContent(h, {
        activeSettingsNav: options.activeSettingsNav,
        items: options.settingsNavItems,
        onNavigateSettings: options.onNavigateSettings,
      }),
    h.div
      .class("shrink-0 space-y-1 border-t border-gray-200/80 px-2 py-2.5 dark:border-obsidian-800")
      .children(
        renderWorkspaceSwitcher(h, {
          activeWorkspace: options.activeWorkspace,
          onClosePopovers: options.onClosePopovers,
          onCreateWorkspace: options.onCreateWorkspace,
          onInviteMembers: options.onInviteMembers,
          onNavigateSettings: options.onNavigateSettings,
          onSelectWorkspace: options.onSelectWorkspace,
          onSignOut: options.onSignOut,
          onToggleWorkspaceMenu: options.onToggleWorkspaceMenu,
          open: options.workspaceMenuOpen,
          workspaces: options.workspaces,
        }),
        options.sidebarMode === "workspace" &&
          renderNavUser(h, {
            onClosePopovers: options.onClosePopovers,
            onNavigateSettings: options.onNavigateSettings,
            onSignOut: options.onSignOut,
            onToggleUserMenu: options.onToggleUserMenu,
            open: options.userMenuOpen,
            user: options.user,
          }),
      ),
  ];

  return h.div
    .class(
      "relative flex min-h-screen w-full flex-col bg-white text-foreground md:bg-gray-100 lg:h-screen lg:flex-row lg:overflow-hidden lg:p-2 dark:bg-obsidian-950",
    )
    .children(
      anyPopoverOpen &&
        h.div
          .attrs({ "aria-hidden": "true" })
          .class("fixed inset-0 z-30 bg-transparent")
          .on("click", options.onClosePopovers),

      // Desktop inset sidebar (232px)
      h.aside
        .attr(
          "aria-label",
          options.sidebarMode === "settings" ? "Settings sidebar" : "Workspace sidebar",
        )
        .class(
          cx(
            "hidden w-[232px] lg:flex lg:h-full lg:shrink-0 lg:flex-col lg:pr-2 select-none",
            anyPopoverOpen ? "lg:z-40" : "lg:z-20",
          ),
        )
        .children(...renderSidebarInner()),

      // Tablet & mobile slide-over navigation drawer (< lg)
      options.mobileMenuOpen &&
        h.div.class("fixed inset-0 z-40 flex lg:hidden").children(
          h.div
            .attrs({ "aria-hidden": "true" })
            .class("fixed inset-0 bg-black/60 backdrop-blur-[1px]")
            .on("click", options.onToggleMobileMenu),
          h.aside
            .attr("aria-label", "Mobile navigation")
            .class(
              "relative z-50 flex w-72 max-w-[84vw] flex-col border-r border-gray-200 bg-gray-100 shadow-xl dark:border-obsidian-800 dark:bg-obsidian-950",
            )
            .on(
              "keydown",
              ({ key }) => {
                if (key !== "Escape") {
                  return undefined;
                }

                return anyPopoverOpen ? options.onClosePopovers : options.onToggleMobileMenu;
              },
              { preventDefault: true },
            )
            .children(
              anyPopoverOpen &&
                h.div
                  .attrs({ "aria-hidden": "true" })
                  .class("fixed inset-0 z-40 bg-transparent")
                  .on("click", options.onClosePopovers),
              ...renderSidebarInner(),
            ),
        ),

      // Mobile sticky top bar (< lg)
      h.div
        .class(
          "sticky top-0 z-20 flex h-14 w-full shrink-0 items-center justify-between border-b border-gray-200 bg-gray-50 px-4 lg:hidden dark:border-obsidian-800 dark:bg-obsidian-900",
        )
        .children(
          h.div
            .class("flex items-center gap-2.5")
            .children(
              PealMarkSvg(h, { size: 22 }),
              h.span
                .class("text-sm font-semibold text-gray-950 dark:text-white")
                .children(options.activeWorkspace.name),
            ),
          h.div.class("flex items-center gap-1").children(
            options.onOpenCommandPalette !== undefined &&
              h.button
                .attrs({
                  "aria-label": "Search",
                  "data-slot": "icon-button",
                  type: "button",
                })
                .class(
                  "inline-flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-200/70 dark:text-obsidian-300 dark:hover:bg-obsidian-800 cursor-pointer",
                )
                .on("click", options.onOpenCommandPalette)
                .children(PealIcon(h, pealIcons.search, "h-4 w-4")),
            h.button
              .attrs({
                "aria-expanded": options.mobileMenuOpen ? "true" : "false",
                "aria-label": "Open navigation menu",
                "data-slot": "icon-button",
                type: "button",
              })
              .class(
                "inline-flex h-9 w-9 items-center justify-center rounded-full text-gray-700 hover:bg-gray-200/70 dark:text-obsidian-200 dark:hover:bg-obsidian-800 cursor-pointer",
              )
              .on("click", options.onToggleMobileMenu)
              .children(PealIcon(h, pealIcons.panelLeft, "h-4.5 w-4.5")),
          ),
        ),

      // Main rounded-2xl canvas + optional right contextView card
      h.div.class("flex min-h-0 min-w-0 flex-1 flex-row gap-x-2").children(
        h.main
          .class(
            "relative flex min-h-0 min-w-0 flex-1 flex-col items-center bg-white lg:overflow-y-auto lg:rounded-2xl lg:border lg:border-gray-200 lg:shadow-xs dark:bg-obsidian-900 dark:lg:border-obsidian-800",
          )
          .children(
            h.div
              .class(
                cx(
                  "flex w-full flex-1 flex-col gap-7 px-4 pt-6 pb-10 md:px-8 md:pt-8",
                  options.wide === true ? "" : "max-w-[1280px]",
                ),
              )
              .children(
                h.header
                  .class(
                    "flex flex-col gap-y-4 md:flex-row md:items-center md:justify-between md:gap-x-4",
                  )
                  .children(
                    h.h1
                      .class(
                        "text-2xl font-medium tracking-[-0.02em] text-gray-950 whitespace-nowrap dark:text-white",
                      )
                      .children(options.pageTitle),
                    h.div.class("flex flex-wrap items-center gap-2").children(
                      options.onOpenCommandPalette !== undefined &&
                        h.button
                          .attrs({
                            "aria-label": "Open command palette",
                            type: "button",
                          })
                          .class(
                            "hidden h-9 items-center gap-2 rounded-full border border-gray-200 bg-gray-50 px-3 text-xs font-medium text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 md:inline-flex dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-400 dark:hover:bg-obsidian-700 dark:hover:text-white cursor-pointer",
                          )
                          .on("click", options.onOpenCommandPalette)
                          .children(
                            PealIcon(h, pealIcons.search, "h-3.5 w-3.5"),
                            h.span.children("Search"),
                            PealKbd(h, { keys: "⌘K" }),
                          ),
                      options.headerActions !== undefined && options.headerActions,
                    ),
                  ),
                h.div.class("flex min-w-0 flex-1 flex-col gap-6").children(options.children),
              ),
          ),

        hasContextView &&
          options.contextView !== undefined &&
          h.aside
            .attr("aria-label", "Details panel")
            .class(
              "hidden h-full w-full flex-1 overflow-y-auto rounded-2xl border border-gray-200 bg-white lg:block lg:max-w-[360px] lg:shadow-xs xl:max-w-[440px] dark:border-obsidian-800 dark:bg-obsidian-900",
            )
            .children(options.contextView),
      ),
    );
};
