import type { View } from "effect/ui";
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
import type { MenuEntry } from "peal-ui/effect/overlays";
import { pealMark } from "peal-ui/effect/peal-mark";
import { uiButton, uiLinkButton, uiThemeToggle } from "peal-ui/effect/primitives";
import { uiWorkspaceShell } from "peal-ui/effect/workspace/shell";
import {
  uiAccountMenu,
  uiSidebarItem,
  uiSidebarSection,
  uiWorkspaceSwitcher,
} from "peal-ui/effect/workspace/sidebar";
import type { WorkspaceOption } from "peal-ui/effect/workspace/sidebar";
import type { ThemePreference } from "peal-ui/lib/theme";
import type { SessionUser } from "#app-context.ts";
import type { Translator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import { goKeys } from "#shell/keys.ts";
import { crumbHrefOf, navigationOf } from "#shell/navigation.ts";
import type { Navigation, Page } from "#shell/navigation.ts";
import { pageLabelOf } from "#shell/workspace-commands.ts";

export { pealMark } from "peal-ui/effect/peal-mark";

/** Centered plain frame for auth, legal, OAuth, and public pages. */
export const plainFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: Locale;
    readonly path?: string;
    readonly title?: string;
    readonly subtitle?: string;
    readonly wide?: boolean;
  },
  content: View.Content<Msg, R>,
) =>
  h.div
    .class("flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10")
    .children(
      h.main.class(Html.classNames("w-full", options.wide ? "max-w-2xl" : "max-w-sm")).children(
        h.div
          .class("mb-6 flex flex-col items-center gap-2 text-center")
          .children(
            h.a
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
            "surface-highlight rounded-xl border border-border bg-card p-6 text-sm text-card-foreground",
          )
          .children(content),
        h.div
          .class("mt-5 flex items-center justify-center gap-3 text-xs text-muted-foreground")
          .children(
            h.a
              .attr("href", localizePath(options.path ?? "/login", "en"))
              .class(
                Html.classNames(
                  "hover:text-foreground",
                  options.locale === "en" && "font-medium text-foreground",
                ),
              )
              .children("English"),
            h.span.attr("aria-hidden", "true").children("·"),
            h.a
              .attr("href", localizePath(options.path ?? "/login", "fr"))
              .class(
                Html.classNames(
                  "hover:text-foreground",
                  options.locale === "fr" && "font-medium text-foreground",
                ),
              )
              .children("Français"),
          ),
      ),
    );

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
      .class("flex h-11 items-center justify-between border-b border-hairline-tertiary px-6")
      .children(
        h.div.class("flex items-center gap-3").children(
          pealMark(h, "size-6"),
          h.span.class("text-sm font-semibold text-foreground").children("Peal"),
          options.backHref !== null &&
            h.a
              .attr("href", localizePath(options.backHref, options.locale))
              .class(
                "ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground",
              )
              .children(icon(h, ArrowLeft, "size-3.5"), options.tr.t("AppPage.back")),
        ),
        h.div.class("flex items-center gap-3 text-xs text-muted-foreground").children(
          h.span(options.user.email),
          uiButton(h, {
            onPress: options.onSignOut,
            size: "xs",
            variant: "ghost",
          }).children(icon(h, LogOut, "size-3.5"), options.tr.t("UserMenu.signOut")),
        ),
      ),
    h.main
      .class("flex flex-1 items-center justify-center px-4 py-10")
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
  readonly unreadNotifications: number;
  readonly sidebarCollapsed: boolean;
  readonly switcherOpen: boolean;
  readonly accountMenuOpen: boolean;
  readonly mobileMenuOpen: boolean;
  readonly agentPanelOpen?: boolean;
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
  readonly onSignOut: Msg;
  readonly onOpenCommandMenu?: Msg;
  readonly onOpenShortcuts?: Msg;
  readonly onStopImpersonating?: Msg;
  readonly theme?: ThemePreference;
  readonly onChangeTheme?: (preference: ThemePreference) => Msg;
  readonly actions?: View.Content<Msg, R>;
  readonly overlays?: View.Input<Msg>;
  readonly pageTitleOverride?: string;
}

/**
 * Dense keyboard-first workspace shell backed by `uiWorkspaceShell`:
 * - `8px` `--canvas` floor gutter (`p-2`)
 * - Collapsible `232px` / `52px` left sidebar rail with workspace switcher,
 *   dense `28px` nav items, section drill-down, and consolidated account menu
 * - Inset `rounded-xl` `--surface-1` workspace frame (`border-border` + `surface-highlight`)
 * - Sticky `44px` location header (`h-11`) with breadcrumbs + `<h1>` + right actions
 * - Zero bottom bar; mobile navigation uses `uiDrawer`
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

  const accountItems: MenuEntry[] = [
    {
      label: options.tr.t("WorkspaceShell.pages.account"),
      value: `nav:/${options.workspaceId}/settings/account`,
    },
    {
      label:
        options.unreadNotifications > 0
          ? `${options.tr.t("WorkspaceShell.pages.notifications")} (${options.unreadNotifications})`
          : options.tr.t("WorkspaceShell.pages.notifications"),
      value: `nav:/${options.workspaceId}/notifications`,
    },
    ...(options.onToggleAgentPanel !== undefined
      ? [
          {
            label: options.tr.t("WorkspaceShell.pages.agent"),
            shortcut: "⌘J",
            value: "action:agent",
          },
        ]
      : []),
    {
      label: options.tr.t("WorkspaceShell.shortcuts"),
      shortcut: "?",
      value: "action:shortcuts",
    },
    {
      label: options.tr.t("WorkspaceShell.docs"),
      value: "external:docs",
    },
    {
      label: options.tr.t("UserMenu.signOut"),
      value: "action:signout",
    },
  ];

  const sidebar = h.nav
    .attr("aria-label", options.tr.t("WorkspaceShell.label"))
    .class("flex min-h-0 flex-1 flex-col gap-2")
    .children(
      uiWorkspaceSwitcher(h, {
        collapsed: options.sidebarCollapsed,
        createLabel: options.tr.t("WorkspaceShell.workspaces.create"),
        currentName: options.workspaceName,
        key: `ws-switcher-${options.workspaceId}`,
        newActionLabel: options.tr.t("WorkspaceShell.pages.newPost"),
        onClose: options.onCloseSwitcher,
        onCreateWorkspace: options.onCreateWorkspace,
        ...(options.onNewPost !== undefined ? { onNewAction: options.onNewPost } : {}),
        onOpen: options.onOpenSwitcher,
        ...(options.onOpenCommandMenu !== undefined
          ? { onOpenCommand: options.onOpenCommandMenu }
          : {}),
        onSelectWorkspace: options.onSelectWorkspace,
        open: options.switcherOpen,
        searchLabel: options.tr.t("CommandMenu.trigger"),
        workspaces: options.workspaces,
      }),
      h.div.class("flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5").children(
        nav.section !== "settings"
          ? nav.groups.map((group, gi) =>
              group.group === null
                ? h.div
                    .key(`g-${gi}`)
                    .class("flex flex-col gap-0.5")
                    .children(
                      ...group.links.map((item) => {
                        const itemIcon = pageIconMap[item.page];
                        const goLetter = goKeys[item.page];

                        return uiSidebarItem(h, {
                          active: item.current,
                          collapsed: options.sidebarCollapsed,
                          href: linkHref(item.href),
                          ...(itemIcon !== undefined ? { icon: itemIcon } : {}),
                          label: pageLabelOf(options.tr, item.page),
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
                        collapsed: options.sidebarCollapsed,
                        href: linkHref(item.href),
                        ...(itemIcon !== undefined ? { icon: itemIcon } : {}),
                        label: pageLabelOf(options.tr, item.page),
                        ...(goLetter !== undefined
                          ? { shortcut: ["G", goLetter.toUpperCase()] }
                          : {}),
                      });
                    }),
                    collapsed: options.sidebarCollapsed,
                    title: options.tr.t(`WorkspaceShell.groups.${group.group}`),
                  }),
            )
          : h.div.class("flex flex-col gap-2").children(
              uiSidebarItem(h, {
                className: "rounded-full text-ink-tertiary hover:text-foreground",
                collapsed: options.sidebarCollapsed,
                href: linkHref(`/${options.workspaceId}`),
                icon: ArrowLeft,
                label: options.tr.t("WorkspaceShell.back", {
                  section: options.tr.t(`WorkspaceShell.sections.${nav.section}`),
                }),
              }),
              ...nav.sectionGroups.map((group, gi) =>
                group.group === null
                  ? h.div
                      .key(`sg-${gi}`)
                      .class("flex flex-col gap-0.5")
                      .children(
                        ...group.links.map((item) =>
                          uiSidebarItem(h, {
                            active: item.current,
                            ...(item.page === "notifications" && options.unreadNotifications > 0
                              ? { badge: options.unreadNotifications }
                              : {}),
                            collapsed: options.sidebarCollapsed,
                            href: linkHref(item.href),
                            label: pageLabelOf(options.tr, item.page),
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
                          collapsed: options.sidebarCollapsed,
                          href: linkHref(item.href),
                          label: pageLabelOf(options.tr, item.page),
                        }),
                      ),
                      collapsed: options.sidebarCollapsed,
                      title: options.tr.t(`WorkspaceShell.sectionGroups.${group.group}`),
                    }),
              ),
            ),
      ),
      // Rail footer: quiet Settings, Mode switch, Admin (staff), sleek Account row + Sign out
      h.div
        .attr("data-slot", "sidebar-footer")
        .class("flex shrink-0 flex-col gap-0.5 pt-2")
        .children(
          nav.section !== "settings" &&
            uiSidebarItem(h, {
              collapsed: options.sidebarCollapsed,
              href: linkHref(nav.settings.href),
              icon: Settings,
              label: options.tr.t("WorkspaceShell.sections.settings"),
              shortcut: ["G", "S"],
            }),
          otherModeHref !== null &&
            uiSidebarItem(h, {
              collapsed: options.sidebarCollapsed,
              href: linkHref(otherModeHref),
              icon: ArrowRightLeft,
              label:
                nav.mode === "studio"
                  ? options.tr.t("WorkspaceShell.modes.api")
                  : options.tr.t("WorkspaceShell.modes.studio"),
            }),
          isStaff &&
            uiSidebarItem(h, {
              collapsed: options.sidebarCollapsed,
              href: linkHref("/admin"),
              icon: Shield,
              label: options.tr.t("WorkspaceShell.admin"),
            }),
          h.div.class("mt-1 flex items-center gap-1").children(
            h.div.class("min-w-0 flex-1").children(
              uiAccountMenu(h, {
                collapsed: options.sidebarCollapsed,
                items: accountItems,
                key: `account-menu-${options.workspaceId}`,
                name: options.user.name || options.user.email,
                onClose: options.onCloseAccountMenu,
                onOpen: options.onOpenAccountMenu,
                onSelect: options.onSelectAccountAction,
                open: options.accountMenuOpen,
                unreadBadge: options.unreadNotifications,
              }),
            ),
            !options.sidebarCollapsed &&
              uiButton(h, {
                ariaLabel: options.tr.t("UserMenu.signOut"),
                className: "shrink-0",
                onPress: options.onSignOut,
                size: "icon-xs",
                variant: "ghost",
              }).children(icon(h, LogOut, "size-3.5")),
          ),
        ),
    );

  const sidebarBottom = h.div.class("flex w-full items-center justify-between gap-1").children(
    options.onOpenShortcuts !== undefined &&
      uiButton(h, {
        ariaLabel: options.tr.t("WorkspaceShell.shortcuts"),
        onPress: options.onOpenShortcuts,
        size: "icon-xs",
        title: `${options.tr.t("WorkspaceShell.shortcuts")} (?)`,
        variant: "ghost",
      }).children(icon(h, HelpCircle, "size-3.5")),
    !options.sidebarCollapsed &&
      options.theme !== undefined &&
      options.onChangeTheme !== undefined &&
      uiThemeToggle(h, {
        compact: true,
        onChange: options.onChangeTheme,
        preference: options.theme,
      }),
  );

  const bottomTray =
    options.onToggleAgentPanel !== undefined
      ? uiButton(h, {
          ariaLabel: options.tr.t("WorkspaceShell.pages.agent"),
          onPress: options.onToggleAgentPanel,
          size: "xs",
          title: `${options.tr.t("WorkspaceShell.pages.agent")} (⌘J)`,
          variant: "ghost",
        }).children(icon(h, Bot, "size-3.5"), options.tr.t("WorkspaceShell.pages.agent"))
      : undefined;

  const banner =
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
                onPress: options.onStopImpersonating,
                size: "xs",
                variant: "outline",
              }).children(options.tr.t("Impersonation.stop")),
          )
      : undefined;

  const agentFloatingPanel =
    options.agentPanelOpen === true
      ? h.section
          .attrs({
            "aria-label": options.tr.t("WorkspaceShell.pages.agent"),
            "data-slot": "agent-drawer",
            role: "region",
          })
          .class(
            "fixed right-4 bottom-4 z-40 flex h-104 w-full max-w-sm flex-col overflow-hidden rounded-xl border border-hairline-strong bg-card shadow-dialog",
          )
          .children(
            h.div
              .class(
                "flex h-11 shrink-0 items-center justify-between border-b border-hairline-tertiary px-3",
              )
              .children(
                h.span
                  .class("inline-flex items-center gap-2 text-xs font-semibold text-foreground")
                  .children(
                    icon(h, Bot, "size-4 text-brand"),
                    options.tr.t("WorkspaceShell.pages.agent"),
                  ),
                h.div.class("flex items-center gap-1").children(
                  options.onToggleAgentPanel !== undefined &&
                    uiButton(h, {
                      ariaLabel: options.tr.t("WorkspaceShell.closeMenu"),
                      onPress: options.onToggleAgentPanel,
                      size: "icon-xs",
                      variant: "ghost",
                    }).children(icon(h, Minus, "size-3.5")),
                  options.onCloseAgentPanel !== undefined &&
                    uiButton(h, {
                      ariaLabel: options.tr.t("Shortcuts.close"),
                      onPress: options.onCloseAgentPanel,
                      size: "icon-xs",
                      variant: "ghost",
                    }).children(icon(h, X, "size-3.5")),
                ),
              ),
            h.div
              .class("flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center")
              .children(
                h.p
                  .class("text-sm font-semibold text-foreground")
                  .children(options.tr.t("Agent.welcome")),
                h.p
                  .class("text-xs text-muted-foreground")
                  .children(options.tr.t("Agent.welcomeLine")),
                uiLinkButton(h, {
                  href: linkHref(`/${options.workspaceId}/agent`),
                  size: "sm",
                  variant: "brand",
                }).children(options.tr.t("WorkspaceShell.pages.agent")),
              ),
          )
      : false;

  const breadcrumbs = nav.breadcrumb.trail.map((crumb) => ({
    href: linkHref(crumbHrefOf(options.workspaceId, crumb, nav.site)),
    label: pageLabelOf(options.tr, crumb),
  }));

  return uiWorkspaceShell(h, {
    ...(options.actions !== undefined ? { actions: options.actions } : {}),
    ...(banner !== undefined ? { banner } : {}),
    ...(bottomTray !== undefined ? { bottomTray } : {}),
    breadcrumbs,
    collapseLabel: options.tr.t("WorkspaceShell.collapseSidebar"),
    collapsed: options.sidebarCollapsed,
    drawerKey: `mobile-nav-${options.workspaceId}`,
    expandLabel: options.tr.t("WorkspaceShell.expandSidebar"),
    main: content,
    mobileMenuLabel: options.tr.t("WorkspaceShell.openMenu"),
    mobileNavLabel: options.tr.t("WorkspaceShell.label"),
    mobileOpen: options.mobileMenuOpen,
    onCloseMobile: options.onCloseMobileMenu,
    onOpenMobile: options.onOpenMobileMenu,
    onToggleCollapsed: options.onToggleSidebar,
    overlays: h.div.class("contents").children(agentFloatingPanel, options.overlays),
    sidebar,
    sidebarBottom,
    title: activeTitle,
  });
};
