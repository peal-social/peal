import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../../tokens/cx.ts";
import type { PealIconNode } from "../PealIcon.ts";
import { PealIcon, pealIcons } from "../PealIcon.ts";
import { PealKbd } from "../PealKbd.ts";

/** Flat workspace navigation items in the rounded sidebar shell. */
export type PealNavId = "publish" | "media" | "analytics" | "ads" | "settings";

/** Flat settings navigation items grouped into Workspace, Developers, and Account. */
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
  readonly workspaceMenuOpen: boolean;
  readonly workspaces: readonly WorkspaceOption[];
}

const navIcons: Readonly<Record<PealNavId, PealIconNode>> = {
  ads: pealIcons.trendingUp,
  analytics: pealIcons.barChart3,
  media: pealIcons.image,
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

const publishingIds = new Set<PealNavId>(["publish", "media"]);
const insightsIds = new Set<PealNavId>(["analytics", "ads"]);
const settingsGroups: readonly ("Workspace" | "Developers" | "Account")[] = [
  "Workspace",
  "Developers",
  "Account",
];

const isPlainPrimaryClick = (event: Html.PointerPayload): boolean =>
  event.button === 0 && !event.meta && !event.ctrl && !event.shift && !event.alt;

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
        "group relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] leading-none transition-colors duration-100",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25",
        options.active
          ? "bg-[#415eee]/12 font-medium text-[#2840bd] dark:bg-[#415eee]/20 dark:text-[#c3cffc]"
          : "font-normal text-neutral-700 hover:bg-neutral-200/60 hover:text-foreground dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-foreground",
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
            ? "text-[#415eee] dark:text-[#c3cffc]"
            : "text-neutral-500 group-hover:text-neutral-800 dark:text-zinc-500 dark:group-hover:text-zinc-200",
        ),
      ),
      h.span.class("min-w-0 flex-1 truncate").children(options.label),
      options.badge !== undefined &&
        h.span
          .class(
            cx(
              "text-[11px] font-medium tabular-nums",
              options.badge === "!"
                ? "text-amber-700 dark:text-amber-400"
                : "text-muted-foreground",
            ),
          )
          .children(options.badge),
    );

/** Top sidebar workspace switcher with popover (Workspace summary, Settings + Invite buttons, Workspaces list + Create workspace). */
const renderWorkspaceSwitcher = <M>(
  h: Html.H<M>,
  options: {
    readonly activeWorkspace: WorkspaceOption;
    readonly onClosePopovers: M;
    readonly onCreateWorkspace: M;
    readonly onInviteMembers?: M | undefined;
    readonly onNavigateSettings: (id: PealSettingsNavId) => M;
    readonly onSelectWorkspace: (workspaceId: string) => M;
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

  const root = options.open
    ? h.div
        .class("relative shrink-0 px-2.5 pt-2.5 pb-1")
        .on("keydown", ({ key }) => (key === "Escape" ? options.onClosePopovers : undefined), {
          preventDefault: true,
        })
    : h.div.class("relative shrink-0 px-2.5 pt-2.5 pb-1");

  return root.children(
    h.button
      .attrs({
        "aria-expanded": options.open ? "true" : "false",
        "aria-haspopup": "menu",
        type: "button",
      })
      .class(
        cx(
          "group relative flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left transition-colors hover:bg-neutral-200/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:hover:bg-zinc-800/70 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
          options.open && "bg-neutral-200/60 dark:bg-zinc-800/70",
        ),
      )
      .on("click", options.onToggleWorkspaceMenu)
      .children(
        h.span
          .class(
            cx(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold text-white ring-1 ring-black/10 dark:ring-white/15",
              options.activeWorkspace.logoColor,
            ),
          )
          .children(options.activeWorkspace.logoInitials),
        h.div
          .class("min-w-0 flex-1 leading-tight")
          .children(
            h.p
              .class("truncate text-[13.5px] font-semibold tracking-[-0.015em] text-foreground")
              .children(options.activeWorkspace.name),
            h.p
              .class("truncate text-[11px] text-muted-foreground")
              .children(options.activeWorkspace.planLabel),
          ),
        PealIcon(h, pealIcons.chevronsUpDown, "h-3.5 w-3.5 shrink-0 text-muted-foreground"),
      ),
    options.open &&
      h.div
        .attrs({ "aria-label": "Workspaces", role: "menu" })
        .class(
          "absolute top-full left-2.5 z-50 mt-1.5 w-[280px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-card shadow-xl shadow-zinc-950/12 dark:shadow-black/60",
        )
        .children(
          // Active workspace summary + Settings & Invite members quick buttons
          h.div.class("p-3.5").children(
            h.div
              .class("flex items-center gap-3")
              .children(
                h.span
                  .class(
                    cx(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white ring-1 ring-black/10 dark:ring-white/15",
                      options.activeWorkspace.logoColor,
                    ),
                  )
                  .children(options.activeWorkspace.logoInitials),
                h.div
                  .class("min-w-0 flex-1 leading-tight")
                  .children(
                    h.p
                      .class(
                        "truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground",
                      )
                      .children(options.activeWorkspace.name),
                    h.p
                      .class("mt-0.5 truncate text-xs text-muted-foreground")
                      .children(memberSubtitle),
                  ),
              ),
            h.div.class("mt-3 flex items-center gap-2").children(
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("general"))
                .children(PealIcon(h, pealIcons.settings, "h-3.5 w-3.5 shrink-0"), "Settings"),
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                )
                .on("click", options.onInviteMembers ?? options.onNavigateSettings("members"))
                .children(
                  PealIcon(h, pealIcons.userPlus, "h-3.5 w-3.5 shrink-0"),
                  "Invite members",
                ),
            ),
          ),
          // Workspaces switcher list + Create workspace
          h.div.class("border-t border-border p-2").children(
            h.p
              .class("px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground")
              .children("Workspaces"),
            h.div.class("space-y-0.5").children(
              options.workspaces.map((ws) => {
                const isCurrent = ws.id === options.activeWorkspace.id;

                return h.button
                  .key(`switcher-${ws.id}`)
                  .attrs({ role: "menuitem", type: "button" })
                  .class(
                    cx(
                      "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                      isCurrent
                        ? "bg-muted font-medium text-foreground"
                        : "text-zinc-700 hover:bg-muted/70 hover:text-foreground dark:text-zinc-300",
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
                    h.span.class("min-w-0 flex-1 truncate text-foreground").children(ws.name),
                    isCurrent && PealIcon(h, pealIcons.check, "h-4 w-4 shrink-0 text-foreground"),
                  );
              }),
            ),
            h.button
              .attrs({ role: "menuitem", type: "button" })
              .class(
                "mt-1 flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] font-medium text-zinc-700 transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:text-zinc-300 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
              )
              .on("click", options.onCreateWorkspace)
              .children(
                h.span
                  .attr("aria-hidden", "true")
                  .class(
                    "inline-flex h-6 w-6 shrink-0 items-center justify-center text-muted-foreground",
                  )
                  .children(PealIcon(h, pealIcons.plus, "h-4 w-4 shrink-0")),
                "Create workspace",
              ),
          ),
        ),
  );
};

/** Bottom workspace-sidebar User Account trigger & menu (User account only: settings gear, Security MFA pill, Appearance, Notifications, Log out). */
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
  const root = options.open
    ? h.div
        .class("relative shrink-0 border-t border-neutral-200/80 p-2 dark:border-zinc-800")
        .on("keydown", ({ key }) => (key === "Escape" ? options.onClosePopovers : undefined), {
          preventDefault: true,
        })
    : h.div.class("relative shrink-0 border-t border-neutral-200/80 p-2 dark:border-zinc-800");

  return root.children(
    h.button
      .attrs({
        "aria-expanded": options.open ? "true" : "false",
        "aria-haspopup": "menu",
        type: "button",
      })
      .class(
        cx(
          "group relative flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-neutral-200/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:hover:bg-zinc-800/70 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
          options.open && "bg-neutral-200/60 dark:bg-zinc-800/70",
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
                "flex h-7 w-7 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950",
              )
              .children(options.user.avatarInitials),
            !mfaOn &&
              h.span
                .attr("aria-hidden", "true")
                .class(
                  "absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#415eee] ring-2 ring-sidebar",
                ),
          ),
        h.div
          .class("min-w-0 flex-1 leading-tight")
          .children(
            h.p
              .class("truncate text-[13px] font-medium text-foreground")
              .children(options.user.name),
            h.p.class("truncate text-[11px] text-muted-foreground").children(options.user.email),
          ),
        PealIcon(h, pealIcons.chevronsUpDown, "h-3.5 w-3.5 shrink-0 text-muted-foreground"),
      ),
    options.open &&
      h.div
        .attrs({ "aria-label": "Account menu", role: "menu" })
        .class(
          "absolute bottom-full left-2 z-50 mb-2 w-[262px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-card shadow-xl shadow-zinc-950/15 dark:shadow-black/65",
        )
        .children(
          // User account section only
          h.div.class("p-2").children(
            h.p
              .class("px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground")
              .children("User account"),
            h.div.class("flex items-center justify-between gap-2 px-2 py-1.5").children(
              h.div
                .class("flex min-w-0 items-center gap-2.5")
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950",
                    )
                    .children(options.user.avatarInitials),
                  h.div
                    .class("min-w-0 leading-tight")
                    .children(
                      h.p
                        .class("truncate text-[13px] font-semibold text-foreground")
                        .children(options.user.name),
                      h.p
                        .class("truncate text-[11px] text-muted-foreground")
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
                  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountGeneral"))
                .children(PealIcon(h, pealIcons.settings, "h-4 w-4 shrink-0")),
            ),
            h.div.class("mt-1 space-y-0.5").children(
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-zinc-700 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:text-zinc-300 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountSecurity"))
                .children(
                  h.span
                    .class("inline-flex items-center gap-2.5")
                    .children(
                      PealIcon(h, pealIcons.shield, "h-4 w-4 shrink-0 text-muted-foreground"),
                      "Security",
                    ),
                  h.span
                    .class(
                      "inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-1.5 py-0.5 text-[11px] font-medium text-foreground",
                    )
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .class(
                          cx("h-1.5 w-1.5 rounded-full", mfaOn ? "bg-emerald-500" : "bg-[#415eee]"),
                        ),
                      mfaOn ? "MFA on" : "MFA off",
                    ),
                ),
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] text-zinc-700 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:text-zinc-300 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountAppearance"))
                .children(
                  PealIcon(h, pealIcons.sunMoon, "h-4 w-4 shrink-0 text-muted-foreground"),
                  "Appearance",
                ),
              h.button
                .attrs({ role: "menuitem", type: "button" })
                .class(
                  "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] text-zinc-700 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:text-zinc-300 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                )
                .on("click", options.onNavigateSettings("accountNotifications"))
                .children(
                  PealIcon(h, pealIcons.bell, "h-4 w-4 shrink-0 text-muted-foreground"),
                  "Notifications",
                ),
            ),
          ),

          // Log out
          h.div.class("border-t border-border p-1.5").children(
            h.button
              .attrs({ role: "menuitem", type: "button" })
              .class(
                "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-zinc-700 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:text-zinc-300 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
              )
              .on("click", options.onSignOut)
              .children(
                PealIcon(h, pealIcons.logOut, "h-4 w-4 shrink-0 text-muted-foreground"),
                "Log out",
              ),
          ),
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
  const publishing = options.navItems.filter((item) => publishingIds.has(item.id));
  const insights = options.navItems.filter((item) => insightsIds.has(item.id));
  const settingsItem = options.navItems.find((item) => item.id === "settings");
  const expiring = options.expiringConnectionsCount ?? 0;
  const onOpenConnectionsHealth = options.onOpenConnectionsHealth;

  return h.nav
    .attr("aria-label", "Primary navigation")
    .class("flex flex-1 flex-col justify-between gap-4 overflow-y-auto px-2.5 py-2.5")
    .children(
      h.div.class("space-y-5").children(
        h.div.class("space-y-0.5").children(
          publishing.map((item) =>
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
            .class("px-2.5 pb-1 text-[12px] font-medium text-muted-foreground")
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

      // Bottom utility: expiring token alert pill + flat Settings item
      h.div.class("space-y-1.5 pt-2").children(
        expiring > 0 &&
          onOpenConnectionsHealth !== undefined &&
          h.button
            .attrs({ type: "button" })
            .class(
              "flex w-full items-center justify-between gap-2 rounded-lg border border-amber-200/90 bg-amber-50/85 px-2.5 py-1.5 text-left text-[11px] font-medium text-amber-900 transition-colors hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/35 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/20 cursor-pointer",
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
              h.span.class("text-[10px] text-amber-700 dark:text-amber-300").children("Fix"),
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
    .class("flex-1 space-y-5 overflow-y-auto px-2.5 py-2.5")
    .children(
      settingsGroups.map((group) => {
        const groupItems = options.items.filter((item) => item.group === group);

        return h.div
          .key(`settings-group-${group}`)
          .class("space-y-0.5")
          .children(
            h.p.class("px-2.5 pb-1 text-[12px] font-medium text-muted-foreground").children(group),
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
 * Rounded inset two-panel application shell in pure Effect UI.
 * Outer `bg-shell-frame` (`8px` bezel) frames a rounded `240px` sidebar card alongside a matching
 * rounded full-height main workspace surface on desktop (`>= lg`), switching to a slide-over drawer
 * with a header trigger on tablet & mobile breakpoints (`< lg`).
 */
export const AppShell = <M, C extends View.Children<M> = [], A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
) => {
  const anyPopoverOpen = options.workspaceMenuOpen || options.userMenuOpen;

  const renderSidebarInner = () => [
    options.sidebarMode === "workspace" &&
      renderWorkspaceSwitcher(h, {
        activeWorkspace: options.activeWorkspace,
        onClosePopovers: options.onClosePopovers,
        onCreateWorkspace: options.onCreateWorkspace,
        onInviteMembers: options.onInviteMembers,
        onNavigateSettings: options.onNavigateSettings,
        onSelectWorkspace: options.onSelectWorkspace,
        onToggleWorkspaceMenu: options.onToggleWorkspaceMenu,
        open: options.workspaceMenuOpen,
        workspaces: options.workspaces,
      }),
    options.sidebarMode === "settings" &&
      h.div.class("shrink-0 px-2.5 pt-2.5 pb-1").children(
        h.a
          .attrs({ "data-slot": "sidebar-link", href: options.backToWorkspaceHref })
          .class(
            "group relative flex h-9 w-full items-center gap-2 rounded-lg px-2 text-[13.5px] font-medium text-muted-foreground transition-colors hover:bg-neutral-200/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:hover:bg-zinc-800/70 dark:focus-visible:ring-zinc-400/25",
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
    options.sidebarMode === "workspace" &&
      renderNavUser(h, {
        onClosePopovers: options.onClosePopovers,
        onNavigateSettings: options.onNavigateSettings,
        onSignOut: options.onSignOut,
        onToggleUserMenu: options.onToggleUserMenu,
        open: options.userMenuOpen,
        user: options.user,
      }),
  ];

  return h.div
    .class(
      "flex min-h-screen flex-col bg-background text-foreground lg:h-screen lg:flex-row lg:overflow-hidden lg:bg-shell-frame",
    )
    .children(
      // Click-outside catcher for Workspace Switcher / User Account popovers (non-focusable backdrop)
      anyPopoverOpen &&
        h.div
          .attrs({ "aria-hidden": "true" })
          .class("fixed inset-0 z-30 bg-transparent")
          .on("click", options.onClosePopovers),

      // Desktop rounded sidebar wrapper (`p-2`, inner 240px rounded panel)
      h.aside
        .attr(
          "aria-label",
          options.sidebarMode === "settings" ? "Settings sidebar" : "Workspace sidebar",
        )
        .class(
          cx(
            "hidden w-[256px] lg:flex lg:h-screen lg:shrink-0 lg:p-2 select-none",
            anyPopoverOpen ? "lg:z-40" : "lg:z-20",
          ),
        )
        .children(
          h.div
            .class(
              "flex size-full flex-col rounded-xl border border-black/[0.05] bg-sidebar dark:border-white/[0.07]",
            )
            .children(...renderSidebarInner()),
        ),

      // Tablet & mobile slide-over navigation drawer (`< lg`)
      options.mobileMenuOpen &&
        h.div.class("fixed inset-0 z-40 flex lg:hidden").children(
          h.div
            .attrs({ "aria-hidden": "true" })
            .class("fixed inset-0 bg-zinc-950/35 backdrop-blur-[1px]")
            .on("click", options.onToggleMobileMenu),
          h.aside
            .attr("aria-label", "Mobile navigation")
            .class(
              "relative z-50 flex w-72 max-w-[84vw] flex-col border-r border-border bg-sidebar shadow-xl",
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

      // Rounded full-height main screen panel (`py-2 pr-2` matching outer 8px shell bezel)
      h.div.class("flex min-w-0 flex-1 flex-col lg:h-screen lg:py-2 lg:pr-2").children(
        h.div
          .class(
            "flex min-h-0 flex-1 flex-col bg-background lg:overflow-hidden lg:rounded-xl lg:border lg:border-black/[0.06] lg:shadow-2xs lg:dark:border-white/[0.08]",
          )
          .children(
            h.header
              .class(
                "sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/80 bg-background/95 px-4 backdrop-blur-xs lg:static lg:px-6",
              )
              .children(
                h.div.class("flex min-w-0 items-center gap-2.5").children(
                  // Tablet & mobile drawer trigger only (hidden on desktop >= lg)
                  h.button
                    .attrs({
                      "aria-expanded": options.mobileMenuOpen ? "true" : "false",
                      "aria-label": "Open navigation menu",
                      "data-slot": "icon-button",
                      type: "button",
                    })
                    .class(
                      "inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 lg:hidden cursor-pointer",
                    )
                    .on("click", options.onToggleMobileMenu)
                    .children(PealIcon(h, pealIcons.panelLeft, "h-4 w-4 shrink-0")),
                  h.span.attr("aria-hidden", "true").class("h-4 w-px bg-border lg:hidden"),
                  h.h1
                    .class(
                      "truncate text-[17px] leading-6 font-semibold tracking-[-0.02em] text-foreground",
                    )
                    .children(options.pageTitle),
                ),
                h.div.class("flex shrink-0 items-center gap-2").children(
                  options.onOpenCommandPalette !== undefined &&
                    h.button
                      .attrs({
                        "aria-keyshortcuts": "Meta+K Control+K",
                        "data-slot": "button",
                        title: "Open command menu (⌘K)",
                        type: "button",
                      })
                      .class(
                        "hidden h-8 items-center gap-2 rounded-lg border border-border bg-sidebar px-2.5 text-xs text-muted-foreground transition-colors hover:border-zinc-300 hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 sm:inline-flex dark:hover:border-zinc-700 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                      )
                      .on("click", options.onOpenCommandPalette)
                      .children(h.span.children("Search"), PealKbd(h, { keys: "⌘K" })),
                  options.headerActions !== undefined && options.headerActions,
                ),
              ),
            h.div
              .class("flex-1 lg:overflow-y-auto")
              .children(
                h.main
                  .class("mx-auto w-full max-w-5xl px-4 py-5 lg:px-7 lg:py-6")
                  .children(options.children),
              ),
          ),
      ),
    );
};
