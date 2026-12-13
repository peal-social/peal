import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Collapsible, Drawer, Menu } from "effect/ui/kit";
import {
  Activity,
  BookOpen,
  Check,
  ChevronDown,
  Ellipsis,
  HelpCircle,
  Home,
  Inbox,
  Keyboard,
  LayoutList,
  LifeBuoy,
  LogOut,
  Menu as MenuIcon,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  Sparkles,
  SquarePen,
} from "lucide";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon, PealMark } from "#lib/icons";
import { HELP_LINKS, openSupportChat } from "#lib/support";
import {
  AppRoute,
  sectionHref,
  sectionRoute,
  WorkspaceSectionSchema,
  type WorkspaceSection,
} from "#routes";
import {
  ComposeUiMessage,
  ComposeUiProvider,
  ShellUiMessage,
  ShellUiProvider,
  WorkspaceSummarySchema,
} from "#shell/providers";
import {
  sidebarPrimarySections,
  sidebarWorkspaceSections,
  type WorkspaceSectionSpec,
} from "#shell/sections";
import { InboxUnreadProvider } from "#sync/domain";
import { Avatar } from "#ui/avatar";
import { Button } from "#ui/button";
import { DrawerBackdrop, DrawerPopup, DrawerTitle, DrawerViewport } from "#ui/drawer";
import { Kbd } from "#ui/kbd";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuPositioner,
  MenuSeparator,
} from "#ui/menu";
import { ResizeHandle, resetResizeHandle } from "#ui/resize-handle";
import { TooltipButton, TooltipLink } from "#ui/tooltip";

const SIDEBAR_WIDTH_CSS_VAR = "--peal-sidebar-width";
const SIDEBAR_WIDTH_STORAGE_KEY = "peal.sidebarWidth";
const SIDEBAR_DEFAULT_WIDTH = 244;

const SupportIdentitySchema = Schema.Struct({
  userId: Schema.String,
  workspaceSlug: Schema.String,
  email: Schema.String,
  name: Schema.String,
  impersonatedBy: Schema.NullOr(Schema.String),
});

const OpenSupportChatCommand = Command.make(
  "peal/shell/OpenSupportChat",
  { args: { person: Schema.NullOr(SupportIdentitySchema) } },
  ({ person }) => Effect.sync(() => openSupportChat(person)),
);

const ResetSidebarWidthCommand = Command.make("peal/shell/ResetSidebarWidth", {}, () =>
  Effect.sync(() =>
    resetResizeHandle(SIDEBAR_WIDTH_CSS_VAR, SIDEBAR_WIDTH_STORAGE_KEY, SIDEBAR_DEFAULT_WIDTH),
  ),
);

const NavProps = Schema.Struct({
  workspace: Schema.String,
  activeSection: Schema.NullOr(WorkspaceSectionSchema),
  unreadInbox: Schema.Boolean,
  workspaces: Schema.optionalKey(Schema.Array(WorkspaceSummarySchema)),
});

const RailMenuKindSchema = Schema.Literals(["none", "workspace", "account", "help"]);

const RailMessage = UiSchema.TaggedEnum({
  SetMenuOpen: { menu: RailMenuKindSchema, open: Schema.Boolean },
  PickedWorkspaceMenu: { value: Schema.String },
  PickedAccountMenu: { value: Schema.String },
  PickedHelpMenu: { value: Schema.String },
  OpenedPalette: {},
  HomePointerEntered: {},
  HomePointerLeft: {},
  DismissedPeek: {},
});

/**
 * Far-left `48px` primary icon rail visible at `> 640px` (`tablet:` & desktop).
 * Houses workspace switcher, core destination shortcuts (Home, Inbox, Agent, Search),
 * signed-in user avatar menu, and help/support resources menu.
 */
export const DesktopRail = Html.component({
  name: "DesktopRail",
  props: NavProps,
  model: Schema.Struct({ openMenu: RailMenuKindSchema }),
  message: RailMessage,
  reads: {
    auth: { owner: AuthProvider, optional: true },
    inboxUnread: { owner: InboxUnreadProvider, optional: true },
  },
}).make({
  init: () => ({ openMenu: "none" }),
  update: {
    SetMenuOpen: ($, { menu, open }) => {
      if (open) {
        return $.evolve({ openMenu: menu }).send(
          ShellUiProvider,
          ShellUiMessage.PeekSidebarDismissed(),
        );
      }
      return $.model.openMenu === menu ? $.evolve({ openMenu: "none" }) : $.model;
    },
    PickedWorkspaceMenu: ($, { value }) => {
      if (value.startsWith("ws:")) {
        const slug = value.slice(3);
        return $.evolve({ openMenu: "none" }).run(
          Router.push(AppRoute, sectionRoute(slug, $.props.activeSection ?? "posts")).pipe(
            Command.asNoop,
          ),
        );
      }
      switch (value) {
        case "settings":
          return $.evolve({ openMenu: "none" }).run(
            Router.push(AppRoute, sectionRoute($.props.workspace, "settings")).pipe(Command.asNoop),
          );
        case "sign-out":
          return $.evolve({ openMenu: "none" }).send(AuthProvider, AuthMessage.SignOutRequested());
        default:
          return $.evolve({ openMenu: "none" });
      }
    },
    PickedAccountMenu: ($, { value }) => {
      switch (value) {
        case "settings":
          return $.evolve({ openMenu: "none" }).run(
            Router.push(AppRoute, sectionRoute($.props.workspace, "settings")).pipe(Command.asNoop),
          );
        case "sign-out":
          return $.evolve({ openMenu: "none" }).send(AuthProvider, AuthMessage.SignOutRequested());
        default:
          return $.evolve({ openMenu: "none" });
      }
    },
    PickedHelpMenu: ($, { value }) => {
      const closed = $.evolve({ openMenu: "none" });
      switch (value) {
        case "support": {
          const user = $.reads.auth?.status === "signed-in" ? $.reads.auth.user : null;
          const person =
            user === null
              ? null
              : {
                  userId: user.id,
                  workspaceSlug: $.props.workspace,
                  email: user.email,
                  name: user.name,
                  impersonatedBy: user.impersonatedBy,
                };
          return closed.run(OpenSupportChatCommand.make({ person }).pipe(Command.asNoop));
        }
        case "shortcuts":
          return closed.send(ShellUiProvider, ShellUiMessage.OpenShortcuts());
        default:
          return closed;
      }
    },
    OpenedPalette: ($) =>
      $.evolve({ openMenu: "none" }).send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    HomePointerEntered: ($) =>
      $.props.activeSection !== "inbox" && $.props.activeSection !== "agent"
        ? $.send(ShellUiProvider, ShellUiMessage.PeekSidebarEntered())
        : $.model,
    HomePointerLeft: ($) =>
      $.props.activeSection !== "inbox" && $.props.activeSection !== "agent"
        ? $.send(ShellUiProvider, ShellUiMessage.PeekSidebarLeft())
        : $.model,
    DismissedPeek: ($) => $.send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed()),
  },
  view: (h, model) => {
    const { workspace, activeSection, workspaces } = h.props;
    const unreadInbox = h.props.unreadInbox || h.reads.inboxUnread === true;
    const authUser = h.reads.auth?.status === "signed-in" ? h.reads.auth.user : null;
    const isSignedIn = authUser !== null;
    const isHomeSection =
      activeSection !== null && activeSection !== "inbox" && activeSection !== "agent";
    const switchableWorkspaces =
      workspaces !== undefined && workspaces.length > 1 ? workspaces : [];
    const railLinkClass = (active: boolean) =>
      cn(
        "relative flex size-8 items-center justify-center rounded-control no-underline " +
          "transition-[background-color,color,transform] duration-150 ease-[var(--peal-ease-out)] active:scale-[0.96]",
        active
          ? "bg-surface-active text-ink-primary"
          : "text-ink-tertiary hover:bg-surface-active/60 hover:text-ink-secondary",
      );

    return h.nav
      .attr("aria-label", t("nav.main"))
      .class(
        "relative z-30 hidden w-[48px] shrink-0 flex-col items-center bg-chrome pt-3.5 pb-3 select-none tablet:flex",
      )
      .children(
        // Top workspace switcher badge: Workspace settings, Switch workspace, Sign out
        Menu(h, {
          key: "workspace-menu",
          props: {
            open: model.openMenu === "workspace",
            side: "right",
            align: "start",
            sideOffset: 8,
            items: [
              { value: "settings", label: t("nav.workspaceSettings") },
              ...switchableWorkspaces.map((ws) => ({
                value: `ws:${ws.slug}`,
                label: ws.name,
                group: "switch-workspace",
              })),
              ...(isSignedIn ? [{ value: "sign-out", label: t("auth.signOut") }] : []),
            ],
          },
          onEmit: (event) => {
            switch (event._tag) {
              case "RequestedOpen":
                return RailMessage.SetMenuOpen({ menu: "workspace", open: true });
              case "RequestedClose":
                return RailMessage.SetMenuOpen({ menu: "workspace", open: false });
              case "Picked":
                return RailMessage.PickedWorkspaceMenu({ value: event.value });
              default:
                return undefined;
            }
          },
          view: (menu) =>
            h.div.class("mb-3").children(
              menu
                .trigger({
                  element: h.button
                    .attr("aria-label", t("nav.workspaceMenu"))
                    .class(
                      "flex size-8 cursor-pointer items-center justify-center rounded-control " +
                        "transition-[background-color,transform] duration-150 ease-[var(--peal-ease-out)] " +
                        "hover:bg-surface-active active:scale-[0.96]",
                    ),
                })
                .children(PealMark(h, { class: "size-6" })),
              menu.mounted
                ? MenuPositioner(h, menu).children(
                    MenuPopup(h, menu).children(
                      MenuItem(h, menu, { value: "settings" }).children(
                        icon(h, Settings),
                        t("nav.workspaceSettings"),
                      ),
                      switchableWorkspaces.length > 0 ? MenuSeparator(h, menu) : undefined,
                      switchableWorkspaces.length > 0
                        ? MenuGroup(h, menu, { group: "switch-workspace" }).children(
                            MenuGroupLabel(h, menu, {
                              group: "switch-workspace",
                              class: "pt-1",
                            }).children(t("workspace.switchHeading")),
                            ...switchableWorkspaces.map((ws) =>
                              MenuItem(h, menu, { value: `ws:${ws.slug}` })
                                .attr("aria-current", ws.slug === workspace ? "true" : undefined)
                                .children(
                                  h.span
                                    .class("flex size-3.5 items-center justify-center")
                                    .children(
                                      ws.slug === workspace
                                        ? icon(h, Check, { class: "size-3 text-brand" })
                                        : undefined,
                                    ),
                                  h.span.class("min-w-0 flex-1 truncate").children(ws.name),
                                ),
                            ),
                          )
                        : undefined,
                      isSignedIn ? MenuSeparator(h, menu) : undefined,
                      isSignedIn
                        ? MenuItem(h, menu, { value: "sign-out", variant: "destructive" }).children(
                            icon(h, LogOut),
                            t("auth.signOut"),
                          )
                        : undefined,
                    ),
                  )
                : undefined,
            ),
        }),
        // Core vertical icon stack with instant-handoff tooltips
        h.div.class("flex flex-col items-center gap-1.5").children(
          TooltipLink(h, {
            key: "rail-home",
            props: {
              href: sectionHref(workspace, "posts"),
              label: t("nav.home"),
              side: "right",
              current: activeSection === "posts",
              // On Home screens, hovering Home peeks the collapsed sidebar directly
              // (or sits beside the open Home sidebar), so suppress a redundant tooltip.
              disabled: isHomeSection,
              class: railLinkClass(isHomeSection),
            },
            onEmit: {
              PointerEntered: () => RailMessage.HomePointerEntered(),
              PointerLeft: () => RailMessage.HomePointerLeft(),
              Clicked: () => RailMessage.DismissedPeek(),
            },
            slots: { icon: icon(h, Home) },
          }),
          TooltipLink(h, {
            key: "rail-inbox",
            props: {
              href: sectionHref(workspace, "inbox"),
              label: unreadInbox ? t("nav.inboxUnread") : t("nav.inbox"),
              tooltipLabel: t("nav.inbox"),
              keys: ["G", "I"],
              side: "right",
              current: activeSection === "inbox",
              class: railLinkClass(activeSection === "inbox"),
            },
            onEmit: {
              PointerEntered: () => undefined,
              PointerLeft: () => undefined,
              Clicked: () => RailMessage.DismissedPeek(),
            },
            slots: {
              icon: h.span
                .class("relative inline-flex items-center justify-center")
                .children(
                  icon(h, Inbox),
                  unreadInbox
                    ? h.span
                        .attr("aria-hidden", "true")
                        .class("absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-brand")
                    : undefined,
                ),
            },
          }),
          TooltipLink(h, {
            key: "rail-agent",
            props: {
              href: sectionHref(workspace, "agent"),
              label: t("nav.agent"),
              keys: ["G", "A"],
              side: "right",
              current: activeSection === "agent",
              class: railLinkClass(activeSection === "agent"),
            },
            onEmit: {
              PointerEntered: () => undefined,
              PointerLeft: () => undefined,
              Clicked: () => RailMessage.DismissedPeek(),
            },
            slots: { icon: icon(h, Sparkles) },
          }),
          TooltipButton(h, {
            key: "rail-search",
            props: {
              label: t("common.search"),
              keys: ["⌘", "K"],
              side: "right",
              sideOffset: 8,
              variant: "ghost",
              size: "icon",
              class: "text-ink-tertiary hover:bg-surface-active/60 hover:text-ink-secondary",
            },
            onEmit: { Pressed: () => RailMessage.OpenedPalette() },
            slots: { icon: icon(h, Search) },
          }),
        ),
        // Bottom utility stack: signed-in user avatar + Help & resources menu
        h.div.class("mt-auto flex flex-col items-center gap-1.5").children(
          authUser !== null
            ? Menu(h, {
                key: "account-menu",
                props: {
                  open: model.openMenu === "account",
                  side: "right",
                  align: "end",
                  sideOffset: 8,
                  items: [
                    { value: "settings", label: t("nav.workspaceSettings") },
                    { value: "sign-out", label: t("auth.signOut") },
                  ],
                },
                onEmit: (event) => {
                  switch (event._tag) {
                    case "RequestedOpen":
                      return RailMessage.SetMenuOpen({ menu: "account", open: true });
                    case "RequestedClose":
                      return RailMessage.SetMenuOpen({ menu: "account", open: false });
                    case "Picked":
                      return RailMessage.PickedAccountMenu({ value: event.value });
                    default:
                      return undefined;
                  }
                },
                view: (menu) =>
                  h.div.children(
                    menu
                      .trigger({
                        element: h.button
                          .attr("aria-label", t("nav.accountMenu"))
                          .class(
                            "flex size-8 cursor-pointer items-center justify-center rounded-full " +
                              "transition-[background-color,transform] duration-150 ease-[var(--peal-ease-out)] " +
                              "hover:bg-surface-active active:scale-[0.96]",
                          ),
                      })
                      .children(
                        Avatar(h, {
                          key: "rail-user-avatar",
                          name: authUser.name.trim() || authUser.email,
                          ...(authUser.image === null ? {} : { src: authUser.image }),
                          size: "sm",
                        }),
                      ),
                    menu.mounted
                      ? MenuPositioner(h, menu).children(
                          MenuPopup(h, menu).children(
                            h.div
                              .class("px-2.5 py-1.5")
                              .children(
                                authUser.name.trim() !== ""
                                  ? h.p
                                      .class("m-0 truncate text-xs font-medium text-ink-primary")
                                      .children(authUser.name.trim())
                                  : undefined,
                                h.p
                                  .class(
                                    cn(
                                      "m-0 truncate",
                                      authUser.name.trim() !== ""
                                        ? "text-[11px] text-ink-tertiary"
                                        : "text-xs font-medium text-ink-primary",
                                    ),
                                  )
                                  .children(authUser.email),
                              ),
                            MenuSeparator(h, menu),
                            MenuItem(h, menu, { value: "settings" }).children(
                              icon(h, Settings),
                              t("nav.workspaceSettings"),
                            ),
                            MenuSeparator(h, menu),
                            MenuItem(h, menu, {
                              value: "sign-out",
                              variant: "destructive",
                            }).children(icon(h, LogOut), t("auth.signOut")),
                          ),
                        )
                      : undefined,
                  ),
              })
            : undefined,
          Menu(h, {
            key: "help-menu",
            props: {
              open: model.openMenu === "help",
              side: "right",
              align: "end",
              sideOffset: 8,
              items: [
                { value: "docs", label: t("help.docs") },
                { value: "support", label: t("help.support") },
                { value: "shortcuts", label: t("help.shortcuts") },
                { value: "status", label: t("help.status") },
                { value: "discord", label: t("help.discord") },
                { value: "changelog", label: t("help.changelog") },
              ],
            },
            onEmit: (event) => {
              switch (event._tag) {
                case "RequestedOpen":
                  return RailMessage.SetMenuOpen({ menu: "help", open: true });
                case "RequestedClose":
                  return RailMessage.SetMenuOpen({ menu: "help", open: false });
                case "Picked":
                  return RailMessage.PickedHelpMenu({ value: event.value });
                default:
                  return undefined;
              }
            },
            view: (menu) =>
              h.div.children(
                menu
                  .trigger({
                    element: h.button
                      .attr("aria-label", t("nav.help"))
                      .class(cn(railLinkClass(model.openMenu === "help"), "cursor-pointer")),
                  })
                  .children(icon(h, HelpCircle, { class: "size-4" })),
                menu.mounted
                  ? MenuPositioner(h, menu).children(
                      MenuPopup(h, menu).children(
                        MenuLinkItem(h, menu, { value: "docs", href: HELP_LINKS.docs })
                          .attrs({ target: "_blank", rel: "noopener noreferrer" })
                          .children(icon(h, BookOpen), t("help.docs")),
                        MenuItem(h, menu, { value: "support" }).children(
                          icon(h, LifeBuoy),
                          t("help.support"),
                        ),
                        MenuItem(h, menu, { value: "shortcuts" }).children(
                          icon(h, Keyboard),
                          h.span.class("flex-1").children(t("help.shortcuts")),
                          Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" })
                            .attr("aria-hidden", "true")
                            .children("?"),
                        ),
                        MenuSeparator(h, menu),
                        MenuLinkItem(h, menu, { value: "status", href: HELP_LINKS.status })
                          .attrs({ target: "_blank", rel: "noopener noreferrer" })
                          .children(icon(h, Activity), t("help.status")),
                        MenuLinkItem(h, menu, { value: "discord", href: HELP_LINKS.discord })
                          .attrs({ target: "_blank", rel: "noopener noreferrer" })
                          .children(icon(h, MessageSquare), t("help.discord")),
                        MenuLinkItem(h, menu, { value: "changelog", href: HELP_LINKS.changelog })
                          .attrs({ target: "_blank", rel: "noopener noreferrer" })
                          .children(icon(h, ScrollText), t("help.changelog")),
                      ),
                    )
                  : undefined,
              ),
          }),
        ),
      );
  },
});

const renderSidebarList = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly keyPrefix: string;
    readonly workspace: string;
    readonly activeSection: WorkspaceSection | null;
    readonly unreadInbox: boolean;
    readonly workspaceCollapsed: boolean;
    readonly flushTop?: boolean | undefined;
    readonly onToggleWorkspaceSection: Msg;
    readonly onRequestCompose: Msg;
    readonly onNavigateLink?: Msg | undefined;
    readonly headerControls?: unknown;
  },
) => {
  const navRow = (spec: WorkspaceSectionSpec) => {
    const active = options.activeSection === spec.section;
    const link = h.a
      .attrs({
        href: sectionHref(options.workspace, spec.section),
        "aria-current": active ? "page" : undefined,
      })
      .class(
        cn(
          "flex h-7 items-center gap-2 rounded-control px-2.5 text-[13px] no-underline " +
            "transition-[background-color,color] duration-150 ease-[var(--peal-ease-out)]",
          active
            ? "bg-surface-active font-medium text-ink-primary"
            : "font-normal text-ink-secondary hover:bg-surface-active/60 hover:text-ink-primary",
        ),
      )
      .children(
        icon(h, spec.iconNode, {
          class: cn(
            "size-3.5 transition-colors duration-150",
            active ? "text-ink-primary" : "text-ink-tertiary",
          ),
        }),
        h.span.class("min-w-0 flex-1 truncate").children(t(spec.labelKey)),
        spec.section === "inbox" && options.unreadInbox
          ? h.span
              .class("inline-flex shrink-0 items-center")
              .children(
                h.span.attr("aria-hidden", "true").class("size-1.5 rounded-full bg-brand"),
                h.span.class("sr-only").children(` (${t("inbox.status.unread")})`),
              )
          : undefined,
      );

    return options.onNavigateLink === undefined ? link : link.on("click", options.onNavigateLink);
  };

  return h.div.class("flex flex-1 flex-col overflow-y-auto px-3 pb-3").children(
    // Header row aligned on the exact y=20.5px baseline of `<main>` Header Row 1
    h.div
      .class(
        cn(
          "mb-1.5 flex h-[44px] shrink-0 items-center justify-between",
          options.flushTop === true ? "mt-0" : "mt-2",
        ),
      )
      .children(
        h.h2.class("m-0 pl-1.5 text-[13px] font-medium text-ink-primary").children(t("nav.home")),
        h.div.class("flex items-center gap-1").children(
          options.headerControls as never,
          TooltipButton(h, {
            key: `${options.keyPrefix}-compose`,
            props: {
              label: t("posts.new"),
              keys: ["C"],
              side: "bottom",
              variant: "pill",
              size: "icon-sm",
            },
            onEmit: { Pressed: () => options.onRequestCompose },
            slots: { icon: icon(h, SquarePen) },
          }),
        ),
      ),
    // Quick top-level destinations
    h.div.class("flex flex-col gap-0.5").children(...sidebarPrimarySections.map(navRow)),
    // Smoothly collapsible Workspace group
    Collapsible(h, {
      key: `${options.keyPrefix}-workspace-group`,
      props: { open: !options.workspaceCollapsed },
      onEmit: {
        Toggled: () => options.onToggleWorkspaceSection,
        Settled: () => undefined,
      },
      view: (collapsible) =>
        collapsible.root(h.div.class("mt-4 flex flex-col gap-0.5")).children(
          collapsible
            .trigger(
              h.button.class(
                "flex h-7 cursor-pointer items-center gap-1 rounded-control px-1.5 text-xs " +
                  "font-medium text-ink-tertiary transition-colors duration-150 hover:text-ink-secondary",
              ),
            )
            .children(
              h.span.children(t("nav.workspace")),
              icon(h, ChevronDown, {
                class: cn(
                  "size-3 text-ink-tertiary transition-transform duration-150 ease-[var(--peal-ease-out)]",
                  options.workspaceCollapsed && "-rotate-90",
                ),
              }),
            ),
          collapsible
            .panel(
              h.div.class(
                "h-[var(--collapsible-panel-height)] overflow-hidden " +
                  "transition-[height,opacity] duration-180 ease-[var(--peal-ease-out)] " +
                  "data-[starting-style]:h-0 data-[starting-style]:opacity-0 " +
                  "data-[ending-style]:h-0 data-[ending-style]:opacity-0",
              ),
            )
            ?.children(
              h.div
                .class("flex flex-col gap-0.5 pt-0.5")
                .children(...sidebarWorkspaceSections.map(navRow)),
            ),
        ),
    }),
  );
};

const SidebarMessage = UiSchema.TaggedEnum({
  SyncedPeeking: { peeking: Schema.Boolean },
  ToggledSection: { section: Schema.String },
  ToggledCollapse: {},
  PinnedOpen: {},
  SetOptionsMenuOpen: { open: Schema.Boolean },
  PickedSidebarOption: { value: Schema.String },
  RequestedCompose: {},
  PeekEntered: {},
  PeekLeft: {},
  PeekDismissed: {},
  NavigatedFromPeek: {},
});

const SidebarModel = Schema.Struct({
  peeking: Schema.Boolean,
  optionsMenuOpen: Schema.Boolean,
  pointerInsidePeek: Schema.Boolean,
});

/**
 * Desktop contextual Home sidebar (`> 880px`):
 * - Expanded: smoothly sized inline sidebar paired with `<peal-resize-handle>`
 * - Collapsed: smoothly slides to `w-0`, while hovering the left edge or `Home`
 *   rail icon reveals a floating elevated peek sidebar that stays open while
 *   hovered or interacting with its options menu and tucks away cleanly on leave.
 * - Global `[` shortcut toggles collapsed state with zero re-renders on `<main>`.
 */
export const DesktopSidebar = Html.component({
  name: "DesktopSidebar",
  props: NavProps,
  model: SidebarModel,
  message: SidebarMessage,
  reads: {
    shell: {
      owner: ShellUiProvider,
      onChange: (shell) =>
        SidebarMessage.SyncedPeeking({
          peeking: shell.desktopSidebarCollapsed && shell.desktopSidebarPeeking,
        }),
    },
    compose: { owner: ComposeUiProvider, optional: true },
    inboxUnread: { owner: InboxUnreadProvider, optional: true },
  },
}).make({
  init: () => ({ peeking: false, optionsMenuOpen: false, pointerInsidePeek: false }),
  update: {
    SyncedPeeking: ($, { peeking }) =>
      $.model.peeking === peeking ? $.model : $.evolve({ peeking }),
    ToggledSection: ($, { section }) =>
      $.send(ShellUiProvider, ShellUiMessage.ToggleSection({ section })),
    ToggledCollapse: ($) =>
      $.evolve({ optionsMenuOpen: false, pointerInsidePeek: false }).send(
        ShellUiProvider,
        ShellUiMessage.ToggleDesktopSidebar(),
      ),
    PinnedOpen: ($) =>
      $.evolve({ optionsMenuOpen: false, pointerInsidePeek: false }).send(
        ShellUiProvider,
        ShellUiMessage.SetDesktopSidebarCollapsed({ collapsed: false }),
      ),
    SetOptionsMenuOpen: ($, { open }) => {
      if (open) {
        return $.evolve({ optionsMenuOpen: true }).send(
          ShellUiProvider,
          ShellUiMessage.PeekSidebarEntered(),
        );
      }
      const next = $.evolve({ optionsMenuOpen: false });
      return $.reads.shell.desktopSidebarPeeking && !$.model.pointerInsidePeek
        ? next.send(ShellUiProvider, ShellUiMessage.PeekSidebarLeft())
        : next;
    },
    PickedSidebarOption: ($, { value }) => {
      const closed = $.evolve({ optionsMenuOpen: false });
      switch (value) {
        case "toggle-collapse":
          return closed
            .evolve({ pointerInsidePeek: false })
            .send(ShellUiProvider, ShellUiMessage.ToggleDesktopSidebar());
        case "reset-width":
          return closed.run(ResetSidebarWidthCommand.make().pipe(Command.asNoop));
        case "palette":
          return closed.send(ShellUiProvider, ShellUiMessage.OpenPalette());
        case "shortcuts":
          return closed.send(ShellUiProvider, ShellUiMessage.OpenShortcuts());
        default:
          return closed;
      }
    },
    RequestedCompose: ($) => {
      const triggered = $.evolve({ optionsMenuOpen: false, pointerInsidePeek: false })
        .send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed())
        .send(ComposeUiProvider, ComposeUiMessage.RequestCompose());
      return $.props.activeSection === "posts"
        ? triggered
        : triggered.run(
            Router.push(AppRoute, sectionRoute($.props.workspace, "posts")).pipe(Command.asNoop),
          );
    },
    PeekEntered: ($) =>
      $.evolve({ pointerInsidePeek: true }).send(
        ShellUiProvider,
        ShellUiMessage.PeekSidebarEntered(),
      ),
    PeekLeft: ($) => {
      const next = $.evolve({ pointerInsidePeek: false });
      return $.model.optionsMenuOpen
        ? next
        : next.send(ShellUiProvider, ShellUiMessage.PeekSidebarLeft());
    },
    PeekDismissed: ($) =>
      $.evolve({ optionsMenuOpen: false, pointerInsidePeek: false }).send(
        ShellUiProvider,
        ShellUiMessage.PeekSidebarDismissed(),
      ),
    NavigatedFromPeek: ($) =>
      $.evolve({ optionsMenuOpen: false, pointerInsidePeek: false }).send(
        ShellUiProvider,
        ShellUiMessage.PeekSidebarDismissed(),
      ),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        {
          key: "[",
          message: SidebarMessage.ToggledCollapse(),
        },
        ...(model.peeking && !model.optionsMenuOpen
          ? [
              {
                key: "Escape",
                message: SidebarMessage.PeekDismissed(),
              },
            ]
          : []),
      ],
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const { desktopSidebarCollapsed, desktopSidebarPeeking, collapsedSections } = h.reads.shell;
    const workspaceCollapsed = collapsedSections.includes("workspace");
    const unreadInbox = h.props.unreadInbox || h.reads.inboxUnread === true;
    const isPeeking = desktopSidebarCollapsed && desktopSidebarPeeking;

    const renderOptionsMenu = (keySuffix: string, isPeekMode: boolean) => {
      const menuOpen = model.optionsMenuOpen && (isPeekMode ? isPeeking : !desktopSidebarCollapsed);
      return Menu(h, {
        key: `sidebar-options-menu-${keySuffix}`,
        props: {
          open: menuOpen,
          side: "bottom",
          align: "end",
          sideOffset: 6,
          items: [
            {
              value: "toggle-collapse",
              label: isPeekMode ? t("nav.pinSidebar") : t("nav.hideSidebar"),
            },
            { value: "reset-width", label: t("nav.resetSidebarWidth") },
            { value: "palette", label: t("palette.label") },
            { value: "shortcuts", label: t("help.shortcuts") },
          ],
        },
        onEmit: (event) => {
          switch (event._tag) {
            case "RequestedOpen":
              return SidebarMessage.SetOptionsMenuOpen({ open: true });
            case "RequestedClose":
              return SidebarMessage.SetOptionsMenuOpen({ open: false });
            case "Picked":
              return SidebarMessage.PickedSidebarOption({ value: event.value });
            default:
              return undefined;
          }
        },
        view: (menu) =>
          h.div.class("inline-flex").children(
            menu
              .trigger({
                element: h.button
                  .attr("aria-label", t("nav.sidebarOptions"))
                  .class(
                    cn(
                      "inline-flex size-7 cursor-pointer items-center justify-center rounded-full " +
                        "transition-[background-color,color,transform] duration-150 " +
                        "ease-[var(--peal-ease-out)] active:scale-[0.96]",
                      menuOpen
                        ? "bg-surface-active text-ink-primary"
                        : "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
                    ),
                  ),
              })
              .children(icon(h, Ellipsis, { class: "size-3.5" })),
            menu.mounted
              ? MenuPositioner(h, menu).children(
                  MenuPopup(h, menu).children(
                    MenuItem(h, menu, { value: "toggle-collapse" }).children(
                      icon(h, isPeekMode ? PanelLeftOpen : PanelLeftClose),
                      h.span
                        .class("flex-1")
                        .children(isPeekMode ? t("nav.pinSidebar") : t("nav.hideSidebar")),
                      Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" })
                        .attr("aria-hidden", "true")
                        .children("["),
                    ),
                    MenuItem(h, menu, { value: "reset-width" }).children(
                      icon(h, RotateCcw),
                      t("nav.resetSidebarWidth"),
                    ),
                    MenuSeparator(h, menu),
                    MenuItem(h, menu, { value: "palette" }).children(
                      icon(h, Search),
                      h.span.class("flex-1").children(t("palette.label")),
                      h.span
                        .attr("aria-hidden", "true")
                        .class("inline-flex items-center gap-0.5")
                        .children(
                          Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("⌘"),
                          Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("K"),
                        ),
                    ),
                    MenuItem(h, menu, { value: "shortcuts" }).children(
                      icon(h, Keyboard),
                      h.span.class("flex-1").children(t("help.shortcuts")),
                      Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" })
                        .attr("aria-hidden", "true")
                        .children("?"),
                    ),
                  ),
                )
              : undefined,
          ),
      });
    };

    const renderHeaderControls = (keySuffix: string, isPeekMode: boolean) =>
      h.div.class("flex items-center gap-0.5").children(
        renderOptionsMenu(keySuffix, isPeekMode),
        TooltipButton(h, {
          key: `sidebar-collapse-${keySuffix}`,
          props: {
            label: isPeekMode ? t("nav.pinSidebar") : t("nav.hideSidebar"),
            keys: ["["],
            side: "bottom",
            variant: "pill-ghost",
            size: "icon-sm",
          },
          onEmit: {
            Pressed: () =>
              isPeekMode ? SidebarMessage.PinnedOpen() : SidebarMessage.ToggledCollapse(),
          },
          slots: {
            icon: icon(h, isPeekMode ? PanelLeftOpen : PanelLeftClose),
          },
        }),
      );

    return h.div.class("hidden shrink-0 items-stretch sidebar:flex").children(
      // Inline flow sidebar + resize handle (smoothly collapses to width 0)
      h.div
        .attrs({
          inert: desktopSidebarCollapsed ? "" : undefined,
          "aria-hidden": desktopSidebarCollapsed ? "true" : undefined,
          "data-collapsed": desktopSidebarCollapsed ? "true" : "false",
        })
        .class(
          cn(
            "flex shrink-0 items-stretch overflow-hidden " +
              "transition-[width,opacity] duration-200 ease-[var(--peal-ease-out)]",
            desktopSidebarCollapsed
              ? "pointer-events-none w-0 max-w-0 opacity-0"
              : "w-[calc(var(--peal-sidebar-width,244px)+1px)] max-w-[40vw] opacity-100",
          ),
        )
        .children(
          h.nav
            .attr("aria-label", t("nav.sidebar"))
            .class(
              "flex w-[var(--peal-sidebar-width,244px)] min-w-0 shrink flex-col bg-chrome select-none",
            )
            .children(
              renderSidebarList(h, {
                keyPrefix: "desktop-inline",
                workspace: h.props.workspace,
                activeSection: h.props.activeSection,
                unreadInbox,
                workspaceCollapsed,
                onToggleWorkspaceSection: SidebarMessage.ToggledSection({
                  section: "workspace",
                }),
                onRequestCompose: SidebarMessage.RequestedCompose(),
                headerControls: renderHeaderControls("inline", false),
              }),
            ),
          ResizeHandle(h, {
            cssVar: SIDEBAR_WIDTH_CSS_VAR,
            storageKey: SIDEBAR_WIDTH_STORAGE_KEY,
            minWidth: 180,
            maxWidth: 420,
            defaultWidth: SIDEBAR_DEFAULT_WIDTH,
            growDirection: "right",
            label: t("nav.resizeSidebar"),
            class: "-mx-[3px]",
          }),
        ),
      // Collapsed left-edge hover trigger strip right beside the 48px rail
      desktopSidebarCollapsed
        ? h.div
            .attr("aria-hidden", "true")
            .attr("data-sidebar-peek-hotzone", "true")
            .class("fixed top-0 bottom-0 left-[48px] z-30 w-3")
            .on("pointerenter", SidebarMessage.PeekEntered())
            .on("pointerleave", SidebarMessage.PeekLeft())
        : undefined,
      // Floating hover-to-peek sidebar sheet when collapsed (flush at left-[48px] over `<main>`'s left edge)
      desktopSidebarCollapsed
        ? h.div
            .attrs({
              inert: isPeeking ? undefined : "",
              "aria-hidden": isPeeking ? undefined : "true",
              "data-sidebar-peek": isPeeking ? "open" : "closed",
            })
            .class(
              cn(
                "fixed top-2 bottom-2 left-[48px] z-40 flex w-[var(--peal-sidebar-width,244px)] max-w-[40vw] " +
                  "flex-col rounded-canvas border-[0.5px] border-overlay bg-chrome shadow-palette select-none " +
                  "transition-[transform,opacity] duration-180 ease-[var(--peal-ease-out)]",
                isPeeking
                  ? "pointer-events-auto translate-x-0 opacity-100"
                  : "pointer-events-none -translate-x-3 opacity-0",
              ),
            )
            .on("pointerenter", SidebarMessage.PeekEntered())
            .on("pointerleave", SidebarMessage.PeekLeft())
            .children(
              // Invisible 6px hit-bridge overlapping the rail seam so gliding right never drops hover
              h.div.attr("aria-hidden", "true").class("absolute top-0 bottom-0 -left-1.5 w-1.5"),
              h.nav
                .attr("aria-label", t("nav.sidebar"))
                .class("flex min-h-0 flex-1 flex-col overflow-hidden")
                .children(
                  renderSidebarList(h, {
                    keyPrefix: "desktop-peek",
                    workspace: h.props.workspace,
                    activeSection: h.props.activeSection,
                    unreadInbox,
                    workspaceCollapsed,
                    flushTop: true,
                    onToggleWorkspaceSection: SidebarMessage.ToggledSection({
                      section: "workspace",
                    }),
                    onRequestCompose: SidebarMessage.RequestedCompose(),
                    onNavigateLink: SidebarMessage.NavigatedFromPeek(),
                    headerControls: renderHeaderControls("peek", true),
                  }),
                ),
            )
        : undefined,
    );
  },
});

const DrawerMessage = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  ToggledSection: { section: Schema.String },
  OpenedPalette: {},
  RequestedCompose: {},
  SwitchedWorkspace: { slug: Schema.String },
  SignedOut: {},
});

/**
 * Slide-out `330px` sidebar drawer used on tablet (`641px–880px`) and mobile
 * (`<= 640px`, triggered from "More" in the bottom dock).
 */
export const TabletSidebarDrawer = Html.component({
  name: "TabletSidebarDrawer",
  props: NavProps,
  model: Schema.Null,
  message: DrawerMessage,
  reads: {
    shell: ShellUiProvider,
    auth: { owner: AuthProvider, optional: true },
    compose: { owner: ComposeUiProvider, optional: true },
    inboxUnread: { owner: InboxUnreadProvider, optional: true },
  },
}).make({
  init: () => null,
  update: {
    SetOpen: ($, { open }) => $.send(ShellUiProvider, ShellUiMessage.SetMobileDrawerOpen({ open })),
    ToggledSection: ($, { section }) =>
      $.send(ShellUiProvider, ShellUiMessage.ToggleSection({ section })),
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    RequestedCompose: ($) => {
      const base = $.send(
        ShellUiProvider,
        ShellUiMessage.SetMobileDrawerOpen({ open: false }),
      ).send(ComposeUiProvider, ComposeUiMessage.RequestCompose());
      return $.props.activeSection === "posts"
        ? base
        : base.run(
            Router.push(AppRoute, sectionRoute($.props.workspace, "posts")).pipe(Command.asNoop),
          );
    },
    SwitchedWorkspace: ($, { slug }) =>
      $.send(ShellUiProvider, ShellUiMessage.SetMobileDrawerOpen({ open: false })).run(
        Router.push(AppRoute, sectionRoute(slug, $.props.activeSection ?? "posts")).pipe(
          Command.asNoop,
        ),
      ),
    SignedOut: ($) =>
      $.send(ShellUiProvider, ShellUiMessage.SetMobileDrawerOpen({ open: false })).send(
        AuthProvider,
        AuthMessage.SignOutRequested(),
      ),
  },
  view: (h) => {
    const { mobileDrawerOpen, collapsedSections } = h.reads.shell;
    const isSignedIn = h.reads.auth?.status === "signed-in";
    const switchableWorkspaces =
      h.props.workspaces !== undefined && h.props.workspaces.length > 1 ? h.props.workspaces : [];
    return Drawer(h, {
      key: "tablet-sidebar-drawer",
      props: { open: mobileDrawerOpen, swipeDirection: "left" },
      onEmit: {
        RequestedOpen: () => DrawerMessage.SetOpen({ open: true }),
        RequestedClose: () => DrawerMessage.SetOpen({ open: false }),
        Snapped: () => undefined,
        Settled: () => undefined,
      },
      view: (drawer) =>
        drawer.portal(h.div)?.children(
          DrawerBackdrop(h, drawer),
          DrawerViewport(h, drawer, { side: "left" }).children(
            DrawerPopup(h, drawer, { side: "left" }).children(
              DrawerTitle(h, drawer, { class: "sr-only" }).children(t("nav.sidebar")),
              renderSidebarList(h, {
                keyPrefix: "tablet-drawer",
                workspace: h.props.workspace,
                activeSection: h.props.activeSection,
                unreadInbox: h.props.unreadInbox || h.reads.inboxUnread === true,
                workspaceCollapsed: collapsedSections.includes("workspace"),
                onToggleWorkspaceSection: DrawerMessage.ToggledSection({
                  section: "workspace",
                }),
                onRequestCompose: DrawerMessage.RequestedCompose(),
                onNavigateLink: DrawerMessage.SetOpen({ open: false }),
                headerControls: Button(h, {
                  variant: "pill-ghost",
                  size: "icon-sm",
                  onPress: DrawerMessage.OpenedPalette(),
                })
                  .attr("aria-label", t("palette.label"))
                  .children(icon(h, Search)),
              }),
              switchableWorkspaces.length > 0
                ? h.div.class("shrink-0 border-t-[0.5px] border-hairline px-3 py-2").children(
                    h.p
                      .id("drawer-workspace-switch-heading")
                      .class("m-0 mb-1 px-2 text-[11px] font-medium text-ink-tertiary")
                      .children(t("workspace.switchHeading")),
                    h.div
                      .attrs({
                        role: "group",
                        "aria-labelledby": "drawer-workspace-switch-heading",
                      })
                      .class("flex max-h-[30dvh] flex-col gap-0.5 overflow-y-auto")
                      .children(
                        ...switchableWorkspaces.map((ws) =>
                          h.button
                            .key(`drawer-ws-${ws.slug}`)
                            .attrs({
                              type: "button",
                              "aria-current": ws.slug === h.props.workspace ? "true" : undefined,
                            })
                            .class(
                              cn(
                                "flex h-7 w-full shrink-0 cursor-pointer items-center gap-2 rounded-control px-2.5 text-left text-[13px] " +
                                  "transition-[background-color,color] duration-150",
                                ws.slug === h.props.workspace
                                  ? "bg-surface-active font-medium text-ink-primary"
                                  : "text-ink-secondary hover:bg-surface-active/60 hover:text-ink-primary",
                              ),
                            )
                            .on("click", DrawerMessage.SwitchedWorkspace({ slug: ws.slug }))
                            .children(
                              h.span
                                .class("flex size-3.5 shrink-0 items-center justify-center")
                                .children(
                                  ws.slug === h.props.workspace
                                    ? icon(h, Check, { class: "size-3 text-brand" })
                                    : undefined,
                                ),
                              h.span.class("min-w-0 flex-1 truncate").children(ws.name),
                            ),
                        ),
                      ),
                  )
                : undefined,
              isSignedIn
                ? h.div
                    .class(
                      "shrink-0 border-t-[0.5px] border-hairline px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]",
                    )
                    .children(
                      h.button
                        .attrs({ type: "button" })
                        .class(
                          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2.5 " +
                            "text-[13px] font-medium text-danger-text transition-[background-color] duration-150 " +
                            "hover:bg-danger-soft",
                        )
                        .on("click", DrawerMessage.SignedOut())
                        .children(icon(h, LogOut, { class: "size-3.5" }), t("auth.signOut")),
                    )
                : undefined,
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});

const TriggerProps = Schema.Struct({
  desktopCollapsible: Schema.optionalKey(Schema.Boolean),
});

const TriggerMessage = UiSchema.TaggedEnum({
  ToggledMobileDrawer: {},
  ExpandedDesktopSidebar: {},
});

/**
 * Header Row 1 sidebar toggle trigger:
 * - Tablet (`641px–880px`): toggles `TabletSidebarDrawer`.
 * - Desktop (`> 880px`) on Home screens when sidebar is collapsed: shows a
 *   `28×28` `"Show sidebar"` button with `[` tooltip that pins it back open.
 */
export const SidebarDrawerTrigger = Html.component({
  name: "SidebarDrawerTrigger",
  props: TriggerProps,
  model: Schema.Null,
  message: TriggerMessage,
  reads: { shell: ShellUiProvider },
}).make({
  init: () => null,
  update: {
    ToggledMobileDrawer: ($) => $.send(ShellUiProvider, ShellUiMessage.ToggleMobileDrawer()),
    ExpandedDesktopSidebar: ($) =>
      $.send(ShellUiProvider, ShellUiMessage.SetDesktopSidebarCollapsed({ collapsed: false })),
  },
  view: (h) => {
    const showDesktopExpand =
      h.props.desktopCollapsible !== false && h.reads.shell.desktopSidebarCollapsed;

    return h.div.class("inline-flex shrink-0 items-center").children(
      Button(h, {
        variant: "pill-ghost",
        size: "icon-pill",
        class: "hidden tablet:inline-flex sidebar:hidden",
        onPress: TriggerMessage.ToggledMobileDrawer(),
      })
        .attrs({
          "aria-label": t("nav.openMenu"),
          "aria-expanded": h.reads.shell.mobileDrawerOpen ? "true" : "false",
        })
        .children(icon(h, PanelLeft)),
      showDesktopExpand
        ? TooltipButton(h, {
            key: "desktop-sidebar-expand",
            props: {
              label: t("nav.showSidebar"),
              keys: ["["],
              side: "bottom",
              variant: "pill-ghost",
              size: "icon-pill",
              expanded: false,
              class: "hidden sidebar:inline-flex",
            },
            onEmit: { Pressed: () => TriggerMessage.ExpandedDesktopSidebar() },
            slots: { icon: icon(h, PanelLeft) },
          })
        : undefined,
    );
  },
});

const MobileDockMessage = UiSchema.TaggedEnum({
  OpenedPalette: {},
  ToggledDrawer: {},
  RequestedCompose: {},
});

/**
 * Floating frosted-glass bottom navigation dock (`h: 56px`, `radius: 28px`)
 * plus circular `56×56` floating Compose FAB, visible exclusively at `<= 640px`.
 */
export const MobileBottomDock = Html.component({
  name: "MobileBottomDock",
  props: NavProps,
  model: Schema.Null,
  message: MobileDockMessage,
  reads: {
    compose: { owner: ComposeUiProvider, optional: true },
    inboxUnread: { owner: InboxUnreadProvider, optional: true },
  },
}).make({
  init: () => null,
  update: {
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    ToggledDrawer: ($) => $.send(ShellUiProvider, ShellUiMessage.ToggleMobileDrawer()),
    RequestedCompose: ($) => {
      const triggered = $.send(ComposeUiProvider, ComposeUiMessage.RequestCompose());
      return $.props.activeSection === "posts"
        ? triggered
        : triggered.run(
            Router.push(AppRoute, sectionRoute($.props.workspace, "posts")).pipe(Command.asNoop),
          );
    },
  },
  view: (h) => {
    const { workspace, activeSection } = h.props;
    const unreadInbox = h.props.unreadInbox || h.reads.inboxUnread === true;
    const dockBtn = (active: boolean) =>
      cn(
        "relative flex h-12 flex-1 items-center justify-center rounded-full no-underline " +
          "transition-[background-color,color] duration-150",
        active
          ? "bg-surface-tab-active text-ink-primary"
          : "text-ink-tertiary active:bg-surface-active/60",
      );

    return h.div.class("hidden mobile:block").children(
      h.nav
        .attr("aria-label", t("nav.mobile"))
        .class(
          "peal-glass fixed right-[76px] bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-3 z-40 " +
            "flex h-[56px] items-center gap-0.5 rounded-dock border-[0.5px] border-overlay px-1 shadow-glass",
        )
        .children(
          h.a
            .attrs({
              href: sectionHref(workspace, "posts"),
              "aria-label": t("nav.posts"),
              "aria-current": activeSection === "posts" ? "page" : undefined,
            })
            .class(dockBtn(activeSection === "posts"))
            .children(icon(h, LayoutList, { class: "size-5" })),
          h.a
            .attrs({
              href: sectionHref(workspace, "inbox"),
              "aria-label": unreadInbox ? t("nav.inboxUnread") : t("nav.inbox"),
              "aria-current": activeSection === "inbox" ? "page" : undefined,
            })
            .class(dockBtn(activeSection === "inbox"))
            .children(
              h.span
                .class("relative inline-flex")
                .children(
                  icon(h, Inbox, { class: "size-5" }),
                  unreadInbox
                    ? h.span
                        .attr("aria-hidden", "true")
                        .class("absolute -top-0.5 -right-1 size-1.5 rounded-full bg-brand")
                    : undefined,
                ),
            ),
          h.a
            .attrs({
              href: sectionHref(workspace, "agent"),
              "aria-label": t("nav.agent"),
              "aria-current": activeSection === "agent" ? "page" : undefined,
            })
            .class(dockBtn(activeSection === "agent"))
            .children(icon(h, Sparkles, { class: "size-5" })),
          h.button
            .attrs({
              type: "button",
              "aria-label": t("common.search"),
            })
            .class(cn(dockBtn(false), "cursor-pointer"))
            .on("click", MobileDockMessage.OpenedPalette())
            .children(icon(h, Search, { class: "size-5" })),
          h.button
            .attrs({
              type: "button",
              "aria-label": t("common.more"),
              "aria-haspopup": "dialog",
            })
            .class(cn(dockBtn(false), "cursor-pointer"))
            .on("click", MobileDockMessage.ToggledDrawer())
            .children(icon(h, MenuIcon, { class: "size-5" })),
        ),
      // Floating circular 56×56 Compose FAB
      h.button
        .attrs({
          type: "button",
          "aria-label": t("posts.new"),
        })
        .class(
          "peal-glass fixed right-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 " +
            "flex size-[56px] cursor-pointer items-center justify-center rounded-full border-[0.5px] " +
            "border-overlay text-ink-primary shadow-glass transition-transform duration-150 active:scale-95",
        )
        .on("click", MobileDockMessage.RequestedCompose())
        .children(icon(h, SquarePen, { class: "size-5" })),
    );
  },
});
