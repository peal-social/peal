import type { Renderer, View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowLeft,
  ArrowRightLeft,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Ellipsis,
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
  Plus,
  Radio,
  Search,
  Settings,
  Shield,
  Sparkles,
  SquarePen,
  Users,
  Webhook,
  X,
} from "lucide";
import type { IconNode } from "lucide";
import { cx } from "peal-ui/effect/cx";
import { icon } from "peal-ui/effect/icon";
import { uiDrawer } from "peal-ui/effect/overlays";
import type { MenuItemEntry } from "peal-ui/effect/overlays";
import { IconMenu } from "peal-ui/effect/overlays/icon-menu";
import { TooltipTrigger } from "peal-ui/effect/overlays/tooltip-trigger";
import { pealMark } from "peal-ui/effect/peal-mark";
import {
  buttonClasses,
  uiButton,
  uiLinkButton,
  uiSkeleton,
  uiThemeToggle,
} from "peal-ui/effect/primitives";
import {
  uiBottomBar,
  uiContextCompose,
  uiContextHeader,
  uiRail,
  uiRailAccount,
  uiRailItem,
  uiRailItemPlaceholder,
  uiRailSwitcher,
} from "peal-ui/effect/workspace/rail";
import type { RailWorkspace } from "peal-ui/effect/workspace/rail";
import { uiWorkspaceShell } from "peal-ui/effect/workspace/shell";
import { uiSidebarItem, uiSidebarSection } from "peal-ui/effect/workspace/sidebar";
import { supportAttributes } from "peal-ui/lib/support/settings";
import type { ThemePreference } from "peal-ui/lib/theme";
import { newChat } from "#agent/panel-state.ts";
import type { PanelState } from "#agent/panel-state.ts";
import type { SessionUser } from "#app-context.ts";
import type { Translator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import {
  agentPanelKey,
  commandMenuKey,
  goKeys,
  helpPageKey,
  newPostKey,
  shortcutSheetKey,
} from "#shell/keys.ts";
import { crumbHrefOf, navigationOf } from "#shell/navigation.ts";
import type { Navigation, Page } from "#shell/navigation.ts";
import { SettingsSidebar } from "#shell/settings-sidebar.ts";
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

/** The rail's menus whose tooltip the caller holds open. */
export type RailTooltip = "account" | "switcher" | null;

export interface WorkspaceFrameOptions<Msg, R = never, RA = never> {
  readonly locale: Locale;
  readonly tr: Translator;
  readonly user: SessionUser;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaces: readonly RailWorkspace[];
  readonly pathname: string;
  readonly permissions: readonly string[];
  readonly permissionsPending?: boolean;
  readonly unreadNotifications: number;
  readonly sidebarCollapsed: boolean;
  readonly switcherOpen: boolean;
  readonly accountMenuOpen: boolean;
  readonly mobileMenuOpen: boolean;
  /** The bottom tab bar's More sheet, below `640px`. */
  readonly moreOpen?: boolean;
  /** Which of the rail's menus shows its tooltip: the switcher's, the account's, or none. */
  readonly railTooltip: RailTooltip;
  readonly onRailTooltip: (tooltip: RailTooltip) => Msg;
  readonly agentPanel?: PanelState;
  readonly agentPanelOpen?: boolean;
  /**
   * The agent's page in the slide-over panel, for a chat (null for a new
   * one): the caller draws it, so the frame needs none of its services.
   */
  readonly agentPanelPage?: (chatId: string | null) => View.Input<Msg, RA>;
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
  /**
   * A row of the account menu, the More sheet or the contextual sidebar's ⋯
   * menu: `nav:<path>`, `theme:<preference>`, `action:<name>` (`signout`,
   * `support`, `sidebar`, `shortcuts`, `help`) or `external:docs`.
   */
  readonly onSelectAccountAction: (action: string) => Msg;
  readonly onToggleAgentPanel?: Msg;
  readonly onCloseAgentPanel?: Msg;
  readonly onOpenMobileMenu: Msg;
  readonly onCloseMobileMenu: Msg;
  readonly onOpenMore?: Msg;
  readonly onCloseMore?: Msg;
  readonly onOpenCommandMenu?: Msg;
  readonly onOpenShortcuts?: Msg;
  /** The rail's Help: the command menu on its Help page, as `?` opens it. */
  readonly onOpenHelp?: Msg;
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
 * The rows of the account menu (DESIGN.md, Rail): what the sidebar's footer
 * held, Settings, the other mode and the staff console for staff, then the
 * theme, the person's own pages (in Settings' sidebar already on a settings
 * page), support, the docs and Sign out. Each row's value is an action of
 * `onSelectAccountAction`.
 */
export const accountMenuItemsOf = (options: {
  readonly tr: Translator;
  readonly nav: Navigation;
  readonly workspaceId: string;
  readonly isStaff: boolean;
  readonly theme: ThemePreference | null;
  readonly unreadNotifications: number;
  readonly supportUnread: number | null;
}): MenuItemEntry[] => {
  const { nav, tr, workspaceId } = options;
  const inSettings = nav.section === "settings";
  const otherMode = nav.mode === "studio" ? "api" : "studio";
  const otherModeHref = nav.modes[otherMode];

  const head: MenuItemEntry[] = [
    ...(inSettings
      ? []
      : [
          {
            icon: Settings,
            label: tr.t("WorkspaceShell.sections.settings"),
            shortcut: ["G", "S"],
            value: `nav:${nav.settings.href}`,
          },
        ]),
    ...(otherModeHref === null
      ? []
      : [
          {
            icon: ArrowRightLeft,
            label: tr.t(`WorkspaceShell.modes.${otherMode}`),
            value: `nav:${otherModeHref}`,
          },
        ]),
    ...(options.isStaff
      ? [{ icon: Shield, label: tr.t("WorkspaceShell.admin"), value: "nav:/admin" }]
      : []),
  ];

  const theme: MenuItemEntry[] =
    options.theme === null
      ? []
      : (["system", "light", "dark"] as const).map((preference, index) => ({
          checked: options.theme === preference,
          label: tr.t(`CommandMenu.theme.${preference}`),
          radioGroup: "theme",
          separatorBefore: index === 0 && head.length > 0,
          value: `theme:${preference}`,
        }));

  const own: MenuItemEntry[] = inSettings
    ? []
    : [
        {
          label: tr.t("WorkspaceShell.pages.account"),
          value: `nav:/${workspaceId}/settings/account`,
        },
        {
          label: tr.t("WorkspaceShell.pages.preferences"),
          value: `nav:/${workspaceId}/settings/account/preferences`,
        },
        {
          label:
            options.unreadNotifications > 0
              ? `${tr.t("WorkspaceShell.pages.notifications")} (${String(options.unreadNotifications)})`
              : tr.t("WorkspaceShell.pages.notifications"),
          value: `nav:/${workspaceId}/notifications`,
        },
      ];

  const help: MenuItemEntry[] = [
    ...(options.supportUnread === null
      ? []
      : [
          {
            label:
              options.supportUnread > 0
                ? `${tr.t("UserMenu.support")} (${String(options.supportUnread)})`
                : tr.t("UserMenu.support"),
            value: "action:support",
          },
        ]),
    { label: tr.t("WorkspaceShell.docs"), value: "external:docs" },
  ];

  const sections = [head, theme, own, help].filter((section) => section.length > 0);

  return [
    ...sections.flatMap((section, index) =>
      section.map((entry, row) =>
        row === 0 && index > 0 ? { ...entry, separatorBefore: true } : entry,
      ),
    ),
    {
      destructive: true,
      label: tr.t("UserMenu.signOut"),
      separatorBefore: true,
      value: "action:signout",
    },
  ];
};

/**
 * Dense keyboard-first workspace shell backed by `uiWorkspaceShell`
 * (DESIGN.md, Rail and Contextual sidebar):
 * - the `48px` icon rail: the workspace switcher, Home, Inbox, Agent and
 *   Search, then Help and the account menu at its foot; below `640px` the
 *   bottom tab bar (Home, Inbox, Agent, Search, More) and the compose button
 * - the `244px` contextual sidebar beside it wider than `880px`: Home's
 *   header (its title, its ⋯ menu, New post) over the workspace's pages, or
 *   the settings sidebar on a settings page; at `880px` and narrower it opens
 *   as a `uiDrawer` from the header's menu button instead
 * - Inset `rounded-xl` `--surface-1` panel (hairline + `--shadow-panel`) wider
 *   than `880px`, full-bleed beside the rail at `880px` and narrower
 * - Sticky `43px` location header (`--workspace-header-height`) with breadcrumbs + `<h1>` + right actions
 */
export const workspaceFrame = <Msg, R = never, RA = never>(
  h: Html.H<Msg>,
  options: WorkspaceFrameOptions<Msg, R, RA>,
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

  const tr = options.tr;
  const linkHref = (path: string): string => localizePath(path, options.locale);
  const isStaff = options.user.role?.split(",").some((r) => r.trim() === "admin") ?? false;
  const personName = options.user.name || options.user.email;

  const supportWebsiteId =
    options.user.impersonatedBy === null ? (options.supportWebsiteId ?? null) : null;

  const accountItems = accountMenuItemsOf({
    isStaff,
    nav,
    supportUnread: supportWebsiteId === null ? null : (options.supportUnread ?? 0),
    theme:
      options.theme !== undefined && options.onChangeTheme !== undefined ? options.theme : null,
    tr,
    unreadNotifications: options.unreadNotifications,
    workspaceId: options.workspaceId,
  });

  const pendingRows = h.div
    .class("flex flex-col gap-1 px-1 py-0.5")
    .children(
      uiSkeleton(h, "h-7 w-full rounded-lg"),
      uiSkeleton(h, "h-7 w-full rounded-lg"),
      uiSkeleton(h, "h-7 w-full rounded-lg"),
      uiSkeleton(h, "h-7 w-full rounded-lg"),
    );

  // The Home context's rows: today's workspace pages in their groups, but
  // Inbox and Agent, which the rail opens.
  const homeRows = (closeOnPress: { readonly onPress?: Msg }) =>
    options.permissionsPending === true
      ? pendingRows
      : nav.groups.map((group, gi) => {
          const rows = group.links.map((item) => {
            const itemIcon = pageIconMap[item.page];
            const goLetter = goKeys[item.page];

            return uiSidebarItem(h, {
              active: item.current,
              href: linkHref(item.href),
              ...(itemIcon !== undefined ? { icon: itemIcon } : {}),
              label: pageLabelOf(tr, item.page),
              ...closeOnPress,
              ...(goLetter !== undefined ? { shortcut: ["G", goLetter.toUpperCase()] } : {}),
            });
          });

          return group.group === null
            ? h.div
                .key(`g-${gi}`)
                .class("flex flex-col gap-px")
                .children(...rows)
            : uiSidebarSection(h, {
                children: rows,
                key: `g-${gi}`,
                title: tr.t(`WorkspaceShell.groups.${group.group}`),
              });
        });

  // Until the inbox and the agent have their own lists here (a later
  // change), their contexts show Home's.
  const homeTitle = nav.mode === "api" ? tr.t("WorkspaceShell.modes.api") : pageLabelOf(tr, "home");

  const contextMenuItems = [
    {
      label: tr.t("WorkspaceShell.collapseSidebar"),
      shortcut: ["["],
      value: "action:sidebar",
    },
    ...(options.onOpenShortcuts !== undefined
      ? [
          {
            label: tr.t("WorkspaceShell.shortcuts"),
            shortcut: [...shortcutKeysOf(shortcutSheetKey)],
            value: "action:shortcuts",
          },
        ]
      : []),
  ];

  const settingsSidebar = (surface: "desktop" | "mobile") =>
    h.nav
      .attr("aria-label", tr.t("WorkspaceShell.sections.settings"))
      .class(cx(surface === "desktop" && "px-3 pt-2", "flex min-h-0 flex-1 flex-col"))
      .children(
        SettingsSidebar(h, {
          key: `${surface === "mobile" ? "mobile-" : ""}settings-sidebar-${options.workspaceId}`,
          ...(surface === "mobile"
            ? {
                onEmit: (event) =>
                  event._tag === "Navigated" ? options.onCloseMobileMenu : undefined,
              }
            : {}),
          props: {
            locale: options.locale,
            pathname: options.pathname,
            pending: options.permissionsPending === true,
            permissions: options.permissions,
            unreadNotifications: options.unreadNotifications,
            workspaceId: options.workspaceId,
          },
        }),
      );

  // Wider than 880px: the context's header row, then its rows.
  const sidebar =
    nav.context === "settings"
      ? settingsSidebar("desktop")
      : h.div.class("flex min-h-0 flex-1 flex-col pt-4").children(
          uiContextHeader(h, {
            ...(options.onNewPost !== undefined
              ? {
                  actions: uiContextCompose(h, {
                    icon: SquarePen,
                    key: "context-compose",
                    label: tr.t("WorkspaceShell.pages.newPost"),
                    onPress: options.onNewPost,
                    shortcut: shortcutKeysOf(newPostKey),
                  }),
                }
              : {}),
            menu: IconMenu(h, {
              key: `context-menu-${options.workspaceId}`,
              onEmit: (event) => options.onSelectAccountAction(event.value),
              props: {
                align: "start",
                items: contextMenuItems,
                label: tr.t("WorkspaceShell.moreOptions", { name: homeTitle }),
              },
              slots: { icon: icon(h, Ellipsis, "size-3.5") },
            }),
            title: homeTitle,
          }),
          h.nav
            .attr("aria-label", tr.t("WorkspaceShell.label"))
            .class("flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-6.5")
            .children(homeRows({})),
        );

  // At 880px and narrower, the drawer's: the rows only, each closing it.
  const mobileSidebar =
    nav.context === "settings"
      ? settingsSidebar("mobile")
      : h.nav
          .attr("aria-label", tr.t("WorkspaceShell.label"))
          .class("flex min-h-0 flex-1 flex-col")
          .children(
            // The context header's New post, which the drawer has no room
            // for, as its first row (below 640px the compose button has it too).
            options.onNewPost !== undefined &&
              h.div.class("mb-2 flex flex-col").children(
                uiSidebarItem(h, {
                  icon: SquarePen,
                  label: tr.t("WorkspaceShell.pages.newPost"),
                  onPress: options.onNewPost,
                }),
              ),
            homeRows({ onPress: options.onCloseMobileMenu }),
          );

  const railLabel = tr.t("WorkspaceShell.rail.label");
  const searchLabel = tr.t("CommandMenu.trigger");
  const helpLabel = tr.t("WorkspaceShell.help");

  const rail = uiRail(h, {
    foot: [
      options.onOpenHelp !== undefined &&
        uiRailItem(h, {
          icon: HelpCircle,
          key: "rail-help",
          label: helpLabel,
          onPress: options.onOpenHelp,
          shortcut: shortcutKeysOf(helpPageKey),
        }),
      uiRailAccount(h, {
        items: accountItems,
        key: `account-menu-${options.workspaceId}`,
        name: personName,
        onClose: options.onCloseAccountMenu,
        onOpen: options.onOpenAccountMenu,
        onSelect: options.onSelectAccountAction,
        onTooltipClose: () => options.onRailTooltip(null),
        onTooltipOpen: () => options.onRailTooltip("account"),
        open: options.accountMenuOpen,
        tooltipLabel: tr.t("UserMenu.trigger", {
          count: options.unreadNotifications,
          name: personName,
        }),
        tooltipOpen: options.railTooltip === "account",
        unread: options.unreadNotifications > 0,
      }),
    ],
    items: [
      uiRailItem(h, {
        current: nav.context === "home",
        href: linkHref(nav.rail.home),
        icon: Home,
        key: "rail-home",
        label: pageLabelOf(tr, "home"),
        // G then H opens PealCreative's Home, so PealAPI's doesn't claim it.
        ...(nav.mode === "studio" ? { shortcut: ["G", "H"] } : {}),
      }),
      // While the permissions load, Inbox and Agent keep their places, so
      // Search doesn't jump when they come.
      ...(options.permissionsPending === true
        ? [uiRailItemPlaceholder(h, "rail-inbox"), uiRailItemPlaceholder(h, "rail-agent")]
        : []),
      nav.rail.inbox !== null &&
        uiRailItem(h, {
          current: nav.context === "inbox",
          href: linkHref(nav.rail.inbox),
          icon: Inbox,
          key: "rail-inbox",
          label: pageLabelOf(tr, "inbox"),
          shortcut: ["G", "I"],
        }),
      nav.rail.agent !== null &&
        uiRailItem(h, {
          current: nav.context === "agent",
          href: linkHref(nav.rail.agent),
          icon: Bot,
          key: "rail-agent",
          label: pageLabelOf(tr, "agent"),
        }),
      options.onOpenCommandMenu !== undefined &&
        uiRailItem(h, {
          icon: Search,
          key: "rail-search",
          label: searchLabel,
          onPress: options.onOpenCommandMenu,
          shortcut: shortcutKeysOf(commandMenuKey),
        }),
    ],
    label: railLabel,
    switcher: uiRailSwitcher(h, {
      createLabel: tr.t("WorkspaceShell.workspaces.create"),
      currentName: options.workspaceName,
      key: `ws-switcher-${options.workspaceId}`,
      onClose: options.onCloseSwitcher,
      onCreateWorkspace: options.onCreateWorkspace,
      onOpen: options.onOpenSwitcher,
      onSelectWorkspace: options.onSelectWorkspace,
      onTooltipClose: () => options.onRailTooltip(null),
      onTooltipOpen: () => options.onRailTooltip("switcher"),
      open: options.switcherOpen,
      tooltipLabel: tr.t("WorkspaceShell.workspaces.tooltip", { name: options.workspaceName }),
      tooltipOpen: options.railTooltip === "switcher",
      workspaces: options.workspaces,
    }),
  });

  const moreLabel = tr.t("WorkspaceShell.rail.more");

  const bottomBar = uiBottomBar(h, {
    ...(options.onNewPost !== undefined
      ? {
          compose: {
            icon: SquarePen,
            label: tr.t("WorkspaceShell.pages.newPost"),
            onPress: options.onNewPost,
          },
        }
      : {}),
    items: [
      {
        current: nav.context === "home",
        href: linkHref(nav.rail.home),
        icon: Home,
        key: "home",
        label: pageLabelOf(tr, "home"),
      },
      ...(nav.rail.inbox !== null
        ? [
            {
              current: nav.context === "inbox",
              href: linkHref(nav.rail.inbox),
              icon: Inbox,
              key: "inbox",
              label: pageLabelOf(tr, "inbox"),
            },
          ]
        : []),
      ...(nav.rail.agent !== null
        ? [
            {
              current: nav.context === "agent",
              href: linkHref(nav.rail.agent),
              icon: Bot,
              key: "agent",
              label: pageLabelOf(tr, "agent"),
            },
          ]
        : []),
      ...(options.onOpenCommandMenu !== undefined
        ? [{ icon: Search, key: "search", label: searchLabel, onPress: options.onOpenCommandMenu }]
        : []),
      ...(options.onOpenMore !== undefined
        ? [
            {
              dot: options.unreadNotifications > 0,
              expanded: options.moreOpen === true,
              icon: Ellipsis,
              key: "more",
              label: moreLabel,
              onPress: options.onOpenMore,
            },
          ]
        : []),
    ],
    label: railLabel,
  });

  // Below 640px, More: what the rail holds besides its items, as rows.
  const moreSheet =
    options.onOpenMore !== undefined &&
    options.onCloseMore !== undefined &&
    uiDrawer(h, {
      content: h.div.class("flex flex-col").children(
        uiSidebarSection(h, {
          children: [
            ...options.workspaces.map((ws) =>
              uiSidebarItem(h, {
                active: ws.active,
                label: ws.name,
                onPress: options.onSelectWorkspace(ws.id),
              }),
            ),
            uiSidebarItem(h, {
              icon: Plus,
              label: tr.t("WorkspaceShell.workspaces.create"),
              onPress: options.onCreateWorkspace,
            }),
          ],
          key: "more-workspaces",
          title: tr.t("CommandMenu.groups.workspaces"),
        }),
        uiSidebarSection(h, {
          children: [
            ...accountItems
              .filter((entry) => !entry.value.startsWith("theme:"))
              .map((entry) =>
                uiSidebarItem(h, {
                  ...(entry.icon !== undefined ? { icon: entry.icon } : {}),
                  label: entry.label,
                  onPress: options.onSelectAccountAction(entry.value),
                }),
              ),
            ...(options.onOpenHelp !== undefined
              ? [
                  uiSidebarItem(h, {
                    icon: HelpCircle,
                    label: helpLabel,
                    onPress: options.onOpenHelp,
                  }),
                ]
              : []),
          ],
          key: "more-account",
          title: personName,
        }),
        options.theme !== undefined &&
          options.onChangeTheme !== undefined &&
          h.div.class("mt-3 flex").children(
            uiThemeToggle(h, {
              compact: true,
              onChange: options.onChangeTheme,
              preference: options.theme,
            }),
          ),
      ),
      key: `more-${options.workspaceId}`,
      onClose: () => options.onCloseMore ?? options.onCloseMobileMenu,
      open: options.moreOpen === true,
      side: "bottom",
      title: moreLabel,
    });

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
              ariaLabel: tr.t("Agent.dock.agent"),
              className: buttonClasses(
                "ghost",
                "xs",
                "h-7 rounded-lg pl-2.5 pr-3 text-ui-xs font-medium text-ink-tertiary hover:text-foreground",
              ),
              label: tr.t("Agent.dock.toggle"),
              shortcut: shortcutKeysOf(agentPanelKey),
              side: "top",
            },
            slots: {
              content: [icon(h, Bot, "size-3.5"), tr.t("Agent.dock.agent")],
            },
          }),
          openTabs.length > 0 &&
            h.div
              .attrs({ "aria-label": tr.t("Agent.dock.tabs"), role: "group" })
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
                          ariaLabel: tr.t("Agent.dock.closeTab", { title: tabLabel }),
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
              tr.t("Impersonation.notice", {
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
                  ? tr.t("Impersonation.stopping")
                  : tr.t("Impersonation.stop"),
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
            "aria-label": tr.t("Agent.panel.label"),
            "data-slot": "agent-drawer",
            role: "region",
          })
          .class(
            "hairline-strong rounded-dialog fixed inset-x-2 bottom-11 z-40 flex h-128 flex-col overflow-hidden bg-popover shadow-dialog max-sm:bottom-(--bottom-bar-tray-top) sm:left-auto sm:right-4 sm:w-full sm:max-w-md",
          )
          .children(
            h.div
              .class(
                "hairline-b flex h-(--workspace-header-height) shrink-0 items-center justify-between px-3",
              )
              .children(
                h.span
                  .class("inline-flex items-center gap-2 text-ui font-medium text-foreground")
                  .children(icon(h, Bot, "size-4 text-brand"), tr.t("Agent.panel.label")),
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
                      label: tr.t("Agent.panel.fullPage"),
                    },
                    slots: { content: icon(h, Maximize2, "size-3.5") },
                  }),
                  options.onToggleAgentPanel !== undefined &&
                    TooltipTrigger(h, {
                      key: "agent-panel-minimize",
                      onEmit: { Pressed: () => options.onToggleAgentPanel },
                      props: {
                        className: buttonClasses("ghost", "icon-xs"),
                        label: tr.t("Agent.panel.minimize"),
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
                        label: tr.t("Agent.panel.close"),
                      },
                      slots: { content: icon(h, X, "size-3.5") },
                    }),
                ),
              ),
            h.div
              .class("flex min-h-0 flex-1 flex-col overflow-hidden")
              .children(
                options.agentPanelPage?.(activePanelChat === newChat ? null : activePanelChat),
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
    bottomBar,
    breadcrumbLabel: tr.t("WorkspaceShell.breadcrumb"),
    breadcrumbs,
    collapseLabel: tr.t("WorkspaceShell.collapseSidebar"),
    collapsed: options.sidebarCollapsed,
    drawerKey: `mobile-nav-${options.workspaceId}`,
    expandLabel: tr.t("WorkspaceShell.expandSidebar"),
    ...(options.headingRef !== undefined ? { headingRef: options.headingRef } : {}),
    main: content,
    mobileMenuLabel: tr.t("WorkspaceShell.openMenu"),
    // On a settings page the sidebar is the settings sidebar, and the
    // drawer and the contextual sidebar say so.
    mobileNavLabel:
      nav.context === "settings"
        ? tr.t("WorkspaceShell.sections.settings")
        : tr.t("WorkspaceShell.label"),
    mobileOpen: options.mobileMenuOpen,
    mobileSidebar,
    onCloseMobile: options.onCloseMobileMenu,
    onOpenMobile: options.onOpenMobileMenu,
    onToggleCollapsed: options.onToggleSidebar,
    overlays: h.div
      .class("contents")
      .children(agentFloatingPanel, supportElement, moreSheet, options.overlays),
    rail,
    sidebar,
    title: activeTitle,
    ...(options.titleIsIdentifier === true ? { titleIsIdentifier: true } : {}),
    ...(options.titleDetail !== undefined ? { titleDetail: options.titleDetail } : {}),
    ...(options.titleAccessory !== undefined ? { titleAccessory: options.titleAccessory } : {}),
  });
};
