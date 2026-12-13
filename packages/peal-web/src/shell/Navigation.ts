import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Drawer, Menu } from "effect/ui/kit";
import {
  Activity,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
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
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuPositioner,
  MenuSeparator,
} from "#ui/menu";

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
        return $.evolve({ openMenu: menu });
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
  },
  view: (h, model) => {
    const { workspace, activeSection, workspaces } = h.props;
    const unreadInbox = h.props.unreadInbox || h.reads.inboxUnread === true;
    const authUser = h.reads.auth?.status === "signed-in" ? h.reads.auth.user : null;
    const isSignedIn = authUser !== null;
    const switchableWorkspaces =
      workspaces !== undefined && workspaces.length > 1 ? workspaces : [];
    const railLinkClass = (active: boolean) =>
      cn(
        "relative flex size-8 items-center justify-center rounded-control no-underline " +
          "transition-[background-color,color] duration-120",
        active
          ? "bg-surface-active text-ink-primary"
          : "text-ink-tertiary hover:bg-surface-active/60 hover:text-ink-secondary",
      );

    return h.nav
      .attr("aria-label", t("nav.main"))
      .class(
        "hidden w-[48px] shrink-0 flex-col items-center bg-chrome pt-3.5 pb-3 select-none tablet:flex",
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
                      "flex size-8 items-center justify-center rounded-control cursor-pointer " +
                        "transition-[background-color] duration-120 hover:bg-surface-active",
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
        // Core vertical icon stack
        h.div.class("flex flex-col items-center gap-1.5").children(
          h.a
            .attrs({
              href: sectionHref(workspace, "posts"),
              "aria-label": t("nav.home"),
              "aria-current": activeSection === "posts" ? "page" : undefined,
            })
            .class(
              railLinkClass(
                activeSection !== null && activeSection !== "inbox" && activeSection !== "agent",
              ),
            )
            .children(icon(h, Home)),
          h.a
            .attrs({
              href: sectionHref(workspace, "inbox"),
              "aria-label": unreadInbox ? t("nav.inboxUnread") : t("nav.inbox"),
              "aria-current": activeSection === "inbox" ? "page" : undefined,
            })
            .class(railLinkClass(activeSection === "inbox"))
            .children(
              icon(h, Inbox),
              unreadInbox
                ? h.span
                    .attr("aria-hidden", "true")
                    .class("absolute top-1.5 right-1.5 size-1.5 rounded-full bg-brand")
                : undefined,
            ),
          h.a
            .attrs({
              href: sectionHref(workspace, "agent"),
              "aria-label": t("nav.agent"),
              "aria-current": activeSection === "agent" ? "page" : undefined,
            })
            .class(railLinkClass(activeSection === "agent"))
            .children(icon(h, Sparkles)),
          h.button
            .attrs({
              type: "button",
              "aria-label": t("common.search"),
            })
            .class(cn(railLinkClass(false), "cursor-pointer"))
            .on("click", RailMessage.OpenedPalette())
            .children(icon(h, Search)),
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
                              "transition-[background-color] duration-120 hover:bg-surface-active",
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
                          t("help.shortcuts"),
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
    readonly workspace: string;
    readonly activeSection: WorkspaceSection | null;
    readonly unreadInbox: boolean;
    readonly workspaceCollapsed: boolean;
    readonly onToggleWorkspaceSection: Msg;
    readonly onOpenPalette: Msg;
    readonly onRequestCompose: Msg;
    readonly onNavigateLink?: Msg | undefined;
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
            "transition-[background-color,color] duration-120",
          active
            ? "bg-surface-active font-medium text-ink-primary"
            : "font-normal text-ink-secondary hover:bg-surface-active/60 hover:text-ink-primary",
        ),
      )
      .children(
        icon(h, spec.iconNode, {
          class: cn("size-3.5", active ? "text-ink-primary" : "text-ink-tertiary"),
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
    // Header row aligned with `<main>` header Row 1
    h.div.class("flex h-[52px] shrink-0 items-center justify-between pt-2 pb-1").children(
      h.h2.class("m-0 pl-1 text-[13px] font-medium text-ink-primary").children(t("nav.home")),
      h.div.class("flex items-center gap-1").children(
        Button(h, {
          variant: "pill-ghost",
          size: "icon-sm",
          onPress: options.onOpenPalette,
        })
          .attr("aria-label", t("nav.sidebarOptions"))
          .children(icon(h, Ellipsis)),
        Button(h, {
          variant: "pill",
          size: "icon-sm",
          onPress: options.onRequestCompose,
        })
          .attr("aria-label", t("posts.new"))
          .children(icon(h, SquarePen)),
      ),
    ),
    // Quick top-level destinations
    h.div.class("flex flex-col gap-0.5").children(...sidebarPrimarySections.map(navRow)),
    // Collapsible Workspace group
    h.div.class("mt-4 flex flex-col gap-0.5").children(
      h.button
        .attrs({
          type: "button",
          "aria-expanded": options.workspaceCollapsed ? "false" : "true",
        })
        .class(
          "flex h-7 items-center gap-1 rounded-control px-1.5 text-xs font-medium " +
            "text-ink-tertiary cursor-pointer hover:text-ink-secondary",
        )
        .on("click", options.onToggleWorkspaceSection)
        .children(
          h.span.children(t("nav.workspace")),
          icon(h, options.workspaceCollapsed ? ChevronRight : ChevronDown, {
            class: "size-3 text-ink-tertiary",
          }),
        ),
      options.workspaceCollapsed
        ? undefined
        : h.div.class("flex flex-col gap-0.5").children(...sidebarWorkspaceSections.map(navRow)),
    ),
  );
};

const SidebarMessage = UiSchema.TaggedEnum({
  ToggledSection: { section: Schema.String },
  OpenedPalette: {},
  RequestedCompose: {},
});

/**
 * Desktop `244px` contextual sidebar visible at `> 880px` (`sidebar:`).
 */
export const DesktopSidebar = Html.component({
  name: "DesktopSidebar",
  props: NavProps,
  model: Schema.Null,
  message: SidebarMessage,
  reads: {
    shell: ShellUiProvider,
    compose: { owner: ComposeUiProvider, optional: true },
    inboxUnread: { owner: InboxUnreadProvider, optional: true },
  },
}).make({
  init: () => null,
  update: {
    ToggledSection: ($, { section }) =>
      $.send(ShellUiProvider, ShellUiMessage.ToggleSection({ section })),
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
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
    const collapsed = h.reads.shell.collapsedSections.includes("workspace");
    const unreadInbox = h.props.unreadInbox || h.reads.inboxUnread === true;
    return h.nav
      .attr("aria-label", t("nav.sidebar"))
      .class(
        "hidden w-[var(--peal-sidebar-width,244px)] max-w-[40vw] shrink-0 flex-col bg-chrome select-none sidebar:flex",
      )
      .children(
        renderSidebarList(h, {
          workspace: h.props.workspace,
          activeSection: h.props.activeSection,
          unreadInbox,
          workspaceCollapsed: collapsed,
          onToggleWorkspaceSection: SidebarMessage.ToggledSection({
            section: "workspace",
          }),
          onOpenPalette: SidebarMessage.OpenedPalette(),
          onRequestCompose: SidebarMessage.RequestedCompose(),
        }),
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
                workspace: h.props.workspace,
                activeSection: h.props.activeSection,
                unreadInbox: h.props.unreadInbox || h.reads.inboxUnread === true,
                workspaceCollapsed: collapsedSections.includes("workspace"),
                onToggleWorkspaceSection: DrawerMessage.ToggledSection({
                  section: "workspace",
                }),
                onOpenPalette: DrawerMessage.OpenedPalette(),
                onRequestCompose: DrawerMessage.RequestedCompose(),
                onNavigateLink: DrawerMessage.SetOpen({ open: false }),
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
                                  "transition-[background-color,color] duration-120",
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
                            "text-[13px] font-medium text-danger-text transition-[background-color] duration-120 " +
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

const TriggerMessage = UiSchema.TaggedEnum({ Toggled: {} });

/**
 * `28×28` sidebar toggle button rendered top-left in `<main>` Header Row 1
 * on tablet viewports (`641px–880px`: `hidden tablet:inline-flex sidebar:hidden`).
 */
export const SidebarDrawerTrigger = Html.component({
  name: "SidebarDrawerTrigger",
  model: Schema.Null,
  message: TriggerMessage,
  reads: { shell: ShellUiProvider },
}).make({
  init: () => null,
  update: {
    Toggled: ($) => $.send(ShellUiProvider, ShellUiMessage.ToggleMobileDrawer()),
  },
  view: (h) =>
    Button(h, {
      variant: "pill-ghost",
      size: "icon-pill",
      class: "hidden tablet:inline-flex sidebar:hidden",
      onPress: TriggerMessage.Toggled(),
    })
      .attrs({
        "aria-label": t("nav.openMenu"),
        "aria-expanded": h.reads.shell.mobileDrawerOpen ? "true" : "false",
      })
      .children(icon(h, PanelLeft)),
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
          "transition-[background-color,color] duration-120",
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
            "border-overlay text-ink-primary shadow-glass transition-transform duration-120 active:scale-95",
        )
        .on("click", MobileDockMessage.RequestedCompose())
        .children(icon(h, SquarePen, { class: "size-5" })),
    );
  },
});
