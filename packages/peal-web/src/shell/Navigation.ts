import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Router, Subscription, UiSchema, type View } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Collapsible, Drawer, Menu, TooltipProvider } from "effect/ui/kit";
import {
  Activity,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  Ellipsis,
  Home,
  Inbox,
  Keyboard,
  LayoutList,
  LifeBuoy,
  LogOut,
  Menu as MenuIcon,
  MessageSquare,
  Orbit,
  PanelLeft,
  ScrollText,
  Search,
  Settings,
  SlidersHorizontal,
  SquarePen,
} from "lucide";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon, PealMark } from "#lib/icons";
import { webAddress } from "#lib/platforms";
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
  isHomeWorkspaceSection,
  sectionSpecById,
  type SidebarConfig,
  type SidebarGroupId,
  type WorkspaceSectionSpec,
} from "#shell/sections";
import { InboxUnreadProvider } from "#sync/domain";
import { Avatar, initialsOf } from "#ui/avatar";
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
import { ResizeHandle } from "#ui/resize-handle";
import { TooltipButton, TooltipLink } from "#ui/tooltip";

export const DESKTOP_SIDEBAR_QUERY = "(width > 880px)";

const RAIL_WIDTH_CSS_VAR = "--peal-rail-width";
const RAIL_COMPACT_WIDTH = 48;
const RAIL_EXPANDED_WIDTH = 88;
const RAIL_SNAP_THRESHOLD = 68;

const SIDEBAR_WIDTH_CSS_VAR = "--peal-sidebar-width";
const SIDEBAR_WIDTH_STORAGE_KEY = "peal.sidebarWidth";
const SIDEBAR_DEFAULT_WIDTH = 244;
const SIDEBAR_COLLAPSE_THRESHOLD = 110;
const EXPAND_SIDEBAR_TRIGGER_ID = "peal-expand-sidebar-trigger";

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

const FocusExpandSidebarButtonCommand = Command.make(
  "peal/shell/FocusExpandSidebarButton",
  {},
  () =>
    Effect.sync(() => {
      if (typeof globalThis.document === "undefined") {
        return;
      }
      const focusIfDropped = () => {
        const doc = globalThis.document;
        const active = doc.activeElement;
        const focusLost =
          active === null ||
          active === doc.body ||
          (active instanceof globalThis.Element && active.closest("[inert]") !== null);
        if (!focusLost) {
          return;
        }
        const el = doc.getElementById(EXPAND_SIDEBAR_TRIGGER_ID);
        if (el instanceof globalThis.HTMLElement) {
          el.focus();
        }
      };
      if (typeof globalThis.requestAnimationFrame === "function") {
        globalThis.requestAnimationFrame(focusIfDropped);
      } else {
        focusIfDropped();
      }
    }),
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
  MediaChanged: { isDesktop: Schema.Boolean },
  PickedWorkspaceMenu: { value: Schema.String },
  PickedAccountMenu: { value: Schema.String },
  PickedHelpMenu: { value: Schema.String },
  SetRailExpanded: { expanded: Schema.Boolean },
  OpenedPalette: {},
  HomePointerEntered: {},
  HomePointerLeft: {},
  DismissedPeek: {},
});

const safeAvatarSrc = (raw: string | null | undefined): string | undefined => {
  if (raw === null || raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  return /^https?:\/\//i.test(trimmed) ? (webAddress(trimmed) ?? undefined) : undefined;
};

const isResizingDocument = (): boolean =>
  typeof globalThis.document !== "undefined" &&
  globalThis.document.documentElement.hasAttribute("data-resizing");

/**
 * Far-left primary navigation rail visible at `> 640px` (`tablet:` & desktop).
 * Draggable right-edge seam snaps cleanly between `48px` compact icon-only mode
 * and `88px` expanded icon-plus-label mode.
 * - Top: workspace monogram badge menu (Workspace settings, Switch workspace).
 * - Middle: core destination shortcuts (Home, Inbox, Agent, Search).
 * - Bottom: signed-in user avatar account menu stacked above the Peal mark
 *   opening Help & resources.
 */
export const DesktopRail = Html.component({
  name: "DesktopRail",
  restore: false,
  props: NavProps,
  model: Schema.Struct({ openMenu: RailMenuKindSchema, isDesktop: Schema.Boolean }),
  message: RailMessage,
  reads: {
    auth: { owner: AuthProvider, optional: true },
    inboxUnread: { owner: InboxUnreadProvider, optional: true },
    shell: { owner: ShellUiProvider, optional: true },
  },
}).make({
  init: () => ({ openMenu: "none", isDesktop: true }),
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
    MediaChanged: ($, { isDesktop }) =>
      $.model.isDesktop === isDesktop ? $.model : $.evolve({ isDesktop }),
    PickedWorkspaceMenu: ($, { value }) => {
      if (value.startsWith("ws:")) {
        const slug = value.slice(3);
        return $.evolve({ openMenu: "none" }).run(
          Router.push(AppRoute, sectionRoute(slug, $.props.activeSection ?? "posts")).pipe(
            Command.asNoop,
          ),
        );
      }
      if (value === "settings") {
        return $.evolve({ openMenu: "none" }).run(
          Router.push(AppRoute, sectionRoute($.props.workspace, "settings")).pipe(Command.asNoop),
        );
      }
      return $.evolve({ openMenu: "none" });
    },
    PickedAccountMenu: ($, { value }) => {
      const closed = $.evolve({ openMenu: "none" });
      switch (value) {
        case "preferences":
          return closed.run(
            Router.push(
              AppRoute,
              AppRoute.WorkspaceSettings({
                params: { workspace: $.props.workspace },
                search: { view: "preferences" },
              }),
            ).pipe(Command.asNoop),
          );
        case "notifications":
          return closed.run(
            Router.push(
              AppRoute,
              AppRoute.WorkspaceSettings({
                params: { workspace: $.props.workspace },
                search: { view: "notifications" },
              }),
            ).pipe(Command.asNoop),
          );
        case "sign-out":
          return closed.send(AuthProvider, AuthMessage.SignOutRequested());
        default:
          return closed;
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
    SetRailExpanded: ($, { expanded }) =>
      $.evolve({ openMenu: "none" }).send(
        ShellUiProvider,
        ShellUiMessage.SetRailExpanded({ expanded }),
      ),
    OpenedPalette: ($) =>
      $.evolve({ openMenu: "none" }).send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    HomePointerEntered: ($) =>
      $.model.isDesktop && isHomeWorkspaceSection($.props.activeSection)
        ? $.send(ShellUiProvider, ShellUiMessage.PeekSidebarEntered())
        : $.model,
    HomePointerLeft: ($) =>
      $.model.isDesktop && isHomeWorkspaceSection($.props.activeSection)
        ? $.send(ShellUiProvider, ShellUiMessage.PeekSidebarLeft())
        : $.model,
    DismissedPeek: ($) => $.send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed()),
  },
  subscriptions: ({ props }) => [
    HtmlSubscription.onMediaQuery(DESKTOP_SIDEBAR_QUERY, (isDesktop) =>
      RailMessage.MediaChanged({ isDesktop }),
    ),
    Subscription.make("dismiss-peek-on-section", props.activeSection ?? "none", () =>
      Stream.make(RailMessage.DismissedPeek()),
    ),
  ],
  view: (h, model) => {
    const { workspace, activeSection, workspaces } = h.props;
    const unreadInbox = h.props.unreadInbox || h.reads.inboxUnread === true;
    const authUser = h.reads.auth?.status === "signed-in" ? h.reads.auth.user : null;
    const userAvatarSrc = safeAvatarSrc(authUser?.image);
    const railExpanded = h.reads.shell?.railExpanded === true;
    const isHomeSection = isHomeWorkspaceSection(activeSection);
    const workspaceList = workspaces ?? [];
    const currentWorkspaceName =
      workspaceList.find((ws) => ws.slug === workspace)?.name ?? workspace;
    const workspaceMonogram = initialsOf(currentWorkspaceName);
    const railIconClass = railExpanded ? "size-[18px]" : "size-4";
    const railLinkClass = (active: boolean) =>
      cn(
        "relative flex items-center justify-center no-underline " +
          "transition-[background-color,color,scale] duration-150 ease-[var(--peal-ease-out)] active:scale-[0.96]",
        railExpanded
          ? "w-[72px] flex-col gap-1 rounded-[12px] px-1 py-2"
          : "size-8 rounded-control",
        active
          ? "bg-surface-active text-ink-primary"
          : "text-ink-tertiary hover:bg-surface-active/60 hover:text-ink-secondary",
      );
    const renderRailTileContent = (
      iconNode: View.Content<typeof RailMessage.Type>,
      label: string,
    ) =>
      railExpanded
        ? h.span
            .class("flex max-w-full flex-col items-center justify-center gap-1")
            .children(
              iconNode,
              h.span
                .class("max-w-full truncate text-[11px] leading-[14px] font-medium")
                .children(label),
            )
        : iconNode;

    return h.nav
      .attrs({
        "aria-label": t("nav.main"),
        "data-rail-expanded": railExpanded ? "true" : "false",
      })
      .class(
        cn(
          "relative z-30 hidden shrink-0 flex-col items-center bg-chrome pt-3.5 pb-3 select-none " +
            "transition-[width] duration-180 ease-[var(--peal-ease-out)] tablet:flex",
          railExpanded ? "w-[88px]" : "w-[48px]",
        ),
      )
      .children(
        // Top workspace monogram badge: Workspace settings & Switch workspace
        Menu(h, {
          key: "workspace-menu",
          props: {
            open: model.openMenu === "workspace",
            side: "bottom",
            align: "start",
            sideOffset: 6,
            items: [
              { value: "settings", label: t("nav.workspaceSettings") },
              ...workspaceList.map((ws) => ({
                value: `ws:${ws.slug}`,
                label: ws.name,
              })),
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
                      cn(
                        "inline-flex h-8 cursor-pointer items-center justify-center gap-0.5 rounded-control px-1 " +
                          "transition-[background-color,scale] duration-150 ease-[var(--peal-ease-out)] active:scale-[0.96]",
                        model.openMenu === "workspace"
                          ? "bg-surface-active"
                          : "hover:bg-surface-active/70",
                      ),
                    ),
                })
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      "flex size-6 shrink-0 items-center justify-center rounded-[7px] " +
                        "bg-brand text-[10px] font-semibold tracking-tight text-brand-foreground shadow-xs",
                    )
                    .children(workspaceMonogram),
                  icon(h, ChevronDown, { class: "size-2.5 shrink-0 text-ink-tertiary" }),
                ),
              menu.mounted
                ? MenuPositioner(h, menu).children(
                    MenuPopup(h, menu, { class: "min-w-[220px]" }).children(
                      MenuItem(h, menu, { value: "settings" }).children(
                        icon(h, Settings),
                        h.span.class("flex-1").children(t("nav.workspaceSettings")),
                        h.span
                          .attr("aria-hidden", "true")
                          .class("inline-flex items-center gap-0.5 text-[10px] text-ink-tertiary")
                          .children(
                            Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("G"),
                            h.span.children(t("palette.then")),
                            Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("S"),
                          ),
                      ),
                      workspaceList.length > 0 ? MenuSeparator(h, menu) : undefined,
                      workspaceList.length > 0
                        ? MenuGroup(h, menu, { group: "switch-workspace" }).children(
                            MenuGroupLabel(h, menu, {
                              group: "switch-workspace",
                              class: "truncate pt-1",
                            }).children(t("workspace.switchHeading")),
                            ...workspaceList.map((ws) =>
                              MenuItem(h, menu, { value: `ws:${ws.slug}` })
                                .attr("aria-current", ws.slug === workspace ? "true" : undefined)
                                .children(
                                  h.span
                                    .attr("aria-hidden", "true")
                                    .class(
                                      "flex size-4 shrink-0 items-center justify-center rounded-[4px] " +
                                        "bg-brand-soft text-[9px] font-semibold text-brand-soft-foreground",
                                    )
                                    .children(initialsOf(ws.name)),
                                  h.span.class("min-w-0 flex-1 truncate").children(ws.name),
                                  ws.slug === workspace
                                    ? icon(h, Check, {
                                        class: "text-brand-soft-foreground",
                                      }).attr("data-icon-accent", "true")
                                    : undefined,
                                ),
                            ),
                          )
                        : undefined,
                    ),
                  )
                : undefined,
            ),
        }),
        // Core vertical icon stack with scoped instant-handoff TooltipProvider
        TooltipProvider(h, {
          key: "rail-tooltip-provider",
          props: { timeout: 400 },
          view: () =>
            h.div.class("flex flex-col items-center gap-1.5").children(
              TooltipLink(h, {
                key: "rail-home",
                props: {
                  href: sectionHref(workspace, "posts"),
                  label: t("nav.home"),
                  side: "right",
                  current: activeSection === "posts",
                  // Suppress tooltip when Home sidebar is active or labels are already visible.
                  tooltipDisabled: isHomeSection || railExpanded,
                  trackPointer: true,
                  class: railLinkClass(isHomeSection),
                },
                onEmit: {
                  PointerEntered: () => RailMessage.HomePointerEntered(),
                  PointerLeft: () => RailMessage.HomePointerLeft(),
                  Clicked: () => RailMessage.DismissedPeek(),
                },
                slots: {
                  icon: renderRailTileContent(
                    icon(h, Home, { class: railIconClass }),
                    t("nav.home"),
                  ),
                },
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
                  tooltipDisabled: railExpanded,
                  class: railLinkClass(activeSection === "inbox"),
                },
                onEmit: {
                  PointerEntered: () => undefined,
                  PointerLeft: () => undefined,
                  Clicked: () => RailMessage.DismissedPeek(),
                },
                slots: {
                  icon: renderRailTileContent(
                    h.span
                      .class("relative inline-flex items-center justify-center")
                      .children(
                        icon(h, Inbox, { class: railIconClass }),
                        unreadInbox
                          ? h.span
                              .attr("aria-hidden", "true")
                              .class("absolute -top-0.5 -right-1 size-1.5 rounded-full bg-brand")
                          : undefined,
                      ),
                    t("nav.inbox"),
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
                  tooltipDisabled: railExpanded,
                  class: railLinkClass(activeSection === "agent"),
                },
                onEmit: {
                  PointerEntered: () => undefined,
                  PointerLeft: () => undefined,
                  Clicked: () => RailMessage.DismissedPeek(),
                },
                slots: {
                  icon: renderRailTileContent(
                    icon(h, Orbit, { class: railIconClass }),
                    t("nav.agent"),
                  ),
                },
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
                  tooltipDisabled: railExpanded,
                  class: cn(
                    "border-0 text-ink-tertiary hover:bg-surface-active/60 hover:text-ink-secondary active:scale-[0.96]",
                    railExpanded
                      ? "h-auto w-[72px] rounded-[12px] px-1 py-2 [&_svg]:size-[18px]"
                      : "size-8 rounded-control [&_svg]:size-4",
                  ),
                },
                onEmit: { Pressed: () => RailMessage.OpenedPalette() },
                slots: {
                  icon: renderRailTileContent(
                    icon(h, Search, { class: railIconClass }),
                    t("common.search"),
                  ),
                },
              }),
            ),
        }),
        // Bottom stack: signed-in user avatar account menu above the Peal Help & resources mark
        h.div.class("mt-auto flex flex-col items-center gap-1.5").children(
          authUser !== null
            ? Menu(h, {
                key: "account-menu",
                props: {
                  open: model.openMenu === "account",
                  side: "top",
                  align: "start",
                  sideOffset: 8,
                  items: [
                    { value: "preferences", label: t("settings.tab.preferences") },
                    { value: "notifications", label: t("settings.tab.notifications") },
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
                            cn(
                              "flex size-8 cursor-pointer items-center justify-center rounded-full " +
                                "transition-[background-color,box-shadow,scale] duration-150 ease-[var(--peal-ease-out)] active:scale-[0.96]",
                              model.openMenu === "account"
                                ? "bg-surface-active ring-1 ring-control"
                                : "hover:bg-surface-active/70",
                            ),
                          ),
                      })
                      .children(
                        Avatar(h, {
                          key: "rail-account-avatar",
                          name: authUser.name || authUser.email,
                          src: userAvatarSrc,
                          size: "sm",
                        }),
                      ),
                    menu.mounted
                      ? MenuPositioner(h, menu).children(
                          MenuPopup(h, menu, { class: "min-w-[228px]" }).children(
                            h.div.class("flex items-center gap-2.5 px-2.5 py-2").children(
                              Avatar(h, {
                                key: "rail-account-menu-avatar",
                                name: authUser.name || authUser.email,
                                src: userAvatarSrc,
                                size: "md",
                              }),
                              h.div
                                .class("min-w-0 flex-1")
                                .children(
                                  authUser.name.trim() !== ""
                                    ? h.p
                                        .class(
                                          "m-0 truncate text-[13px] font-medium text-ink-primary",
                                        )
                                        .children(authUser.name)
                                    : undefined,
                                  h.p
                                    .class("m-0 truncate text-[11px] text-ink-tertiary")
                                    .children(authUser.email),
                                ),
                            ),
                            MenuSeparator(h, menu),
                            MenuItem(h, menu, { value: "preferences" }).children(
                              icon(h, SlidersHorizontal),
                              t("settings.tab.preferences"),
                            ),
                            MenuItem(h, menu, { value: "notifications" }).children(
                              icon(h, Bell),
                              t("settings.tab.notifications"),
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
              side: "top",
              align: "start",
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
                      .class(
                        cn(
                          "flex size-8 cursor-pointer items-center justify-center rounded-full " +
                            "transition-[background-color,opacity,scale] duration-150 ease-[var(--peal-ease-out)] active:scale-[0.96]",
                          model.openMenu === "help"
                            ? "bg-surface-active opacity-100"
                            : "opacity-85 hover:bg-surface-active/70 hover:opacity-100",
                        ),
                      ),
                  })
                  .children(PealMark(h, { class: "size-[18px]" })),
                menu.mounted
                  ? MenuPositioner(h, menu).children(
                      MenuPopup(h, menu, { class: "min-w-[216px]" }).children(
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
                          h.span
                            .attr("aria-hidden", "true")
                            .class("inline-flex items-center gap-0.5")
                            .children(
                              Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("⌘"),
                              Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("/"),
                            ),
                        ),
                        MenuLinkItem(h, menu, { value: "status", href: HELP_LINKS.status })
                          .attrs({ target: "_blank", rel: "noopener noreferrer" })
                          .children(icon(h, Activity), t("help.status")),
                        MenuLinkItem(h, menu, { value: "discord", href: HELP_LINKS.discord })
                          .attrs({ target: "_blank", rel: "noopener noreferrer" })
                          .children(icon(h, MessageSquare), t("help.discord")),
                        MenuSeparator(h, menu),
                        MenuLinkItem(h, menu, { value: "changelog", href: HELP_LINKS.changelog })
                          .attrs({ target: "_blank", rel: "noopener noreferrer" })
                          .children(icon(h, ScrollText), t("help.changelog")),
                      ),
                    )
                  : undefined,
              ),
          }),
        ),
        // Draggable snap-resize seam on the rail's right edge (48px compact <-> 88px expanded)
        ResizeHandle(h, {
          cssVar: RAIL_WIDTH_CSS_VAR,
          storageKey: "",
          minWidth: RAIL_COMPACT_WIDTH,
          maxWidth: RAIL_EXPANDED_WIDTH,
          defaultWidth: railExpanded ? RAIL_EXPANDED_WIDTH : RAIL_COMPACT_WIDTH,
          snapThreshold: RAIL_SNAP_THRESHOLD,
          growDirection: "right",
          label: t("nav.resizeRail"),
          onSnap: ({ expanded }) => RailMessage.SetRailExpanded({ expanded }),
          class: "absolute top-0 -right-[3px] bottom-0 z-30",
        }),
      );
  },
});

const renderSidebarList = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly keyPrefix: string;
    readonly workspace: string;
    readonly activeSection: WorkspaceSection | null;
    readonly sidebarConfig: SidebarConfig;
    readonly collapsedSections: ReadonlyArray<string>;
    readonly flushTop?: boolean | undefined;
    readonly tooltipDisabled?: boolean | undefined;
    readonly onToggleSection: (section: SidebarGroupId) => Msg;
    readonly onRequestCompose: Msg;
    readonly onNavigateLink?: Msg | undefined;
    readonly headerControls?: View.Content<Msg> | undefined;
  },
) => {
  const hiddenSet = new Set<string>(options.sidebarConfig.hidden);

  const navRow = (spec: WorkspaceSectionSpec) => {
    const active = options.activeSection === spec.section;
    const link = h.a
      .key(`${options.keyPrefix}-nav-${spec.section}`)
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
      );

    return options.onNavigateLink === undefined ? link : link.on("click", options.onNavigateLink);
  };

  const visibleGroups = options.sidebarConfig.groupOrder
    .map((groupId, groupIdx) => ({
      groupId,
      groupIdx,
      visibleSpecs: options.sidebarConfig[groupId]
        .filter((id) => !hiddenSet.has(id))
        .map((id) => sectionSpecById[id]),
    }))
    .filter((entry) => entry.visibleSpecs.length > 0);

  const renderGroup = (entry: (typeof visibleGroups)[number], visibleIdx: number) => {
    const { groupId, groupIdx, visibleSpecs } = entry;

    // Top Personal section sits directly under "Home" without an extra heading;
    // Workspace (or Personal when moved below Workspace) renders as a collapsible group.
    if (groupId === "personal" && groupIdx === 0) {
      return h.div
        .key(`${options.keyPrefix}-group-personal`)
        .class("flex flex-col gap-0.5")
        .children(...visibleSpecs.map(navRow));
    }

    const collapsed = options.collapsedSections.includes(groupId);
    const label = groupId === "personal" ? t("nav.personal") : t("nav.workspace");

    return Collapsible(h, {
      key: `${options.keyPrefix}-${groupId}-group`,
      props: { open: !collapsed },
      onEmit: {
        Toggled: () => options.onToggleSection(groupId),
        Settled: () => undefined,
      },
      view: (collapsible) =>
        collapsible
          .root(h.div.class(cn("flex flex-col gap-0.5", visibleIdx > 0 && "mt-4")))
          .children(
            collapsible
              .trigger(
                h.button.class(
                  "flex h-7 cursor-pointer items-center gap-1 rounded-control px-1.5 text-xs " +
                    "font-medium text-ink-tertiary transition-colors duration-150 hover:text-ink-secondary",
                ),
              )
              .children(
                h.span.children(label),
                icon(h, ChevronDown, {
                  class: cn(
                    "size-3 text-ink-tertiary transition-[rotate] duration-150 ease-[var(--peal-ease-out)]",
                    collapsed && "-rotate-90",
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
                h.div.class("flex flex-col gap-0.5 pt-0.5").children(...visibleSpecs.map(navRow)),
              ),
          ),
    });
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
        TooltipProvider(h, {
          key: `${options.keyPrefix}-header-tooltips`,
          props: { timeout: 400 },
          view: () =>
            h.div.class("flex items-center gap-1").children(
              options.headerControls,
              TooltipButton(h, {
                key: `${options.keyPrefix}-compose`,
                props: {
                  label: t("posts.new"),
                  keys: ["C"],
                  side: "bottom",
                  variant: "pill",
                  size: "icon-sm",
                  ...(options.tooltipDisabled === true ? { tooltipDisabled: true } : {}),
                },
                onEmit: { Pressed: () => options.onRequestCompose },
                slots: { icon: icon(h, SquarePen) },
              }),
            ),
        }),
      ),
    ...visibleGroups.map(renderGroup),
  );
};

const SidebarMessage = UiSchema.TaggedEnum({
  SyncedShellState: { peeking: Schema.Boolean, peekSuppressed: Schema.Boolean },
  MediaChanged: { isDesktop: Schema.Boolean },
  ToggledSection: { section: Schema.String },
  ToggledCollapse: {},
  CollapsedByDrag: {},
  CollapseSwipeEnded: {},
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
  peekSuppressed: Schema.Boolean,
  isDesktop: Schema.Boolean,
  optionsMenuOpen: Schema.Boolean,
  pointerInsidePeek: Schema.Boolean,
});

/**
 * Desktop contextual Home sidebar (`> 880px`):
 * - Expanded: smoothly sized inline sidebar paired with `<peal-resize-handle>`
 *   (dragging left past `110px` collapses cleanly)
 * - Collapsed: smoothly slides to `w-0`, while hovering the left edge or `Home`
 *   rail icon reveals a floating elevated peek sidebar that stays open while
 *   hovered or interacting with its options menu and tucks away cleanly on leave.
 * - Global `[` shortcut toggles collapsed state with zero re-renders on `<main>`.
 */
export const DesktopSidebar = Html.component({
  name: "DesktopSidebar",
  restore: false,
  props: NavProps,
  model: SidebarModel,
  message: SidebarMessage,
  reads: {
    shell: {
      owner: ShellUiProvider,
      onChange: (shell) =>
        SidebarMessage.SyncedShellState({
          peeking: shell.desktopSidebarCollapsed && shell.desktopSidebarPeeking,
          peekSuppressed: shell.peekSuppressed,
        }),
    },
    compose: { owner: ComposeUiProvider, optional: true },
  },
}).make({
  init: () => ({
    peeking: false,
    peekSuppressed: false,
    isDesktop: true,
    optionsMenuOpen: false,
    pointerInsidePeek: false,
  }),
  update: {
    SyncedShellState: ($, { peeking, peekSuppressed }) => {
      if ($.model.peeking === peeking && $.model.peekSuppressed === peekSuppressed) {
        return $.model;
      }
      return peeking
        ? $.evolve({ peeking: true, peekSuppressed })
        : $.evolve({
            peeking: false,
            peekSuppressed,
            optionsMenuOpen: false,
            pointerInsidePeek: false,
          });
    },
    MediaChanged: ($, { isDesktop }) => {
      if ($.model.isDesktop === isDesktop) {
        return $.model;
      }
      if (!isDesktop) {
        return $.evolve({
          isDesktop: false,
          peeking: false,
          peekSuppressed: false,
          optionsMenuOpen: false,
          pointerInsidePeek: false,
        }).send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed());
      }
      return $.evolve({ isDesktop: true });
    },
    ToggledSection: ($, { section }) =>
      $.send(ShellUiProvider, ShellUiMessage.ToggleSection({ section })),
    ToggledCollapse: ($) => {
      const collapsing = !$.reads.shell.desktopSidebarCollapsed;
      const step = $.evolve({
        peeking: false,
        peekSuppressed: false,
        optionsMenuOpen: false,
        pointerInsidePeek: false,
      }).send(ShellUiProvider, ShellUiMessage.ToggleDesktopSidebar());
      return collapsing
        ? step.run(FocusExpandSidebarButtonCommand.make().pipe(Command.asNoop))
        : step;
    },
    CollapsedByDrag: ($) =>
      $.evolve({
        peeking: false,
        optionsMenuOpen: false,
        pointerInsidePeek: false,
        peekSuppressed: true,
      })
        .send(ShellUiProvider, ShellUiMessage.CollapseDesktopSidebarByDrag())
        .run(FocusExpandSidebarButtonCommand.make().pipe(Command.asNoop)),
    CollapseSwipeEnded: ($) =>
      $.model.peekSuppressed
        ? $.evolve({ peekSuppressed: false }).send(
            ShellUiProvider,
            ShellUiMessage.ReleasePeekSuppression(),
          )
        : $.model,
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
      if (value === "customize") {
        return closed
          .evolve({ pointerInsidePeek: false })
          .send(ShellUiProvider, ShellUiMessage.OpenCustomizeSidebar());
      }
      return closed;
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
      $.model.isDesktop && !$.model.peekSuppressed
        ? $.evolve({ pointerInsidePeek: true }).send(
            ShellUiProvider,
            ShellUiMessage.PeekSidebarEntered(),
          )
        : $.model,
    PeekLeft: ($) => {
      const next = $.evolve({ pointerInsidePeek: false });
      return $.model.optionsMenuOpen
        ? next
        : next.send(ShellUiProvider, ShellUiMessage.PeekSidebarLeft());
    },
    PeekDismissed: ($) =>
      $.evolve({
        peeking: false,
        peekSuppressed: false,
        optionsMenuOpen: false,
        pointerInsidePeek: false,
      }).send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed()),
    NavigatedFromPeek: ($) =>
      $.evolve({
        peeking: false,
        peekSuppressed: false,
        optionsMenuOpen: false,
        pointerInsidePeek: false,
      }).send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed()),
  },
  subscriptions: ({ model }) => [
    Subscription.make("dismiss-stale-peek-on-mount", Stream.make(SidebarMessage.PeekDismissed())),
    HtmlSubscription.onMediaQuery(DESKTOP_SIDEBAR_QUERY, (isDesktop) =>
      SidebarMessage.MediaChanged({ isDesktop }),
    ),
    ...(model.isDesktop
      ? [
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
        ]
      : []),
    ...(model.peeking || model.peekSuppressed
      ? [HtmlSubscription.onWindow("blur", () => SidebarMessage.PeekDismissed())]
      : []),
    ...(model.peekSuppressed
      ? [
          HtmlSubscription.onDocument("pointerup", () => SidebarMessage.CollapseSwipeEnded()),
          HtmlSubscription.onDocument("pointercancel", () => SidebarMessage.CollapseSwipeEnded()),
        ]
      : []),
  ],
  view: (h, model) => {
    const {
      desktopSidebarCollapsed,
      desktopSidebarPeeking,
      railExpanded,
      collapsedSections,
      sidebarConfig,
    } = h.reads.shell;
    const isPeeking = model.isDesktop && desktopSidebarCollapsed && desktopSidebarPeeking;

    const renderOptionsMenu = (keySuffix: string, isPeekMode: boolean) => {
      const menuOpen = model.optionsMenuOpen && (isPeekMode ? isPeeking : !desktopSidebarCollapsed);
      return Menu(h, {
        key: `sidebar-options-menu-${keySuffix}`,
        props: {
          open: menuOpen,
          side: "bottom",
          align: "end",
          sideOffset: 6,
          items: [{ value: "customize", label: t("nav.customizeSidebar") }],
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
                        "transition-[background-color,color,scale] duration-150 " +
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
                    MenuItem(h, menu, { value: "customize" }).children(
                      icon(h, SlidersHorizontal),
                      t("nav.customizeSidebar"),
                    ),
                  ),
                )
              : undefined,
          ),
      });
    };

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
            "flex max-w-[40vw] shrink-0 items-stretch overflow-hidden " +
              "transition-[width,opacity] duration-200 ease-[var(--peal-ease-out)]",
            desktopSidebarCollapsed
              ? "pointer-events-none w-0 opacity-0"
              : "w-[calc(var(--peal-sidebar-width,244px)+1px)] opacity-100",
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
                sidebarConfig,
                collapsedSections,
                tooltipDisabled: desktopSidebarCollapsed,
                onToggleSection: (section) => SidebarMessage.ToggledSection({ section }),
                onRequestCompose: SidebarMessage.RequestedCompose(),
                headerControls: renderOptionsMenu("inline", false),
              }),
            ),
          ResizeHandle(h, {
            cssVar: SIDEBAR_WIDTH_CSS_VAR,
            storageKey: SIDEBAR_WIDTH_STORAGE_KEY,
            minWidth: 180,
            maxWidth: 420,
            defaultWidth: SIDEBAR_DEFAULT_WIDTH,
            collapseThreshold: SIDEBAR_COLLAPSE_THRESHOLD,
            growDirection: "right",
            label: t("nav.resizeSidebar"),
            onCollapse: SidebarMessage.CollapsedByDrag(),
            class: "-mx-[3px]",
          }),
        ),
      // Collapsed left-edge hover trigger strip (`8px`, cleared of the 3px rail resize overhang)
      desktopSidebarCollapsed
        ? h.div
            .attr("aria-hidden", "true")
            .attr("data-sidebar-peek-hotzone", "true")
            .class(
              cn("fixed top-0 bottom-0 z-20 w-2", railExpanded ? "left-[91px]" : "left-[51px]"),
            )
            .on("pointerenter", (event) =>
              event.pointerType === "touch" || isResizingDocument()
                ? undefined
                : SidebarMessage.PeekEntered(),
            )
            .on("pointerleave", (event) =>
              event.pointerType === "touch" ? undefined : SidebarMessage.PeekLeft(),
            )
        : undefined,
      // Floating hover-to-peek sidebar sheet when collapsed (flush against the active rail edge)
      desktopSidebarCollapsed
        ? h.div
            .attrs({
              inert: isPeeking ? undefined : "",
              "aria-hidden": isPeeking ? undefined : "true",
              "data-sidebar-peek": isPeeking ? "open" : "closed",
            })
            .class(
              cn(
                "fixed top-2 bottom-2 z-40 flex w-[var(--peal-sidebar-width,244px)] max-w-[40vw] " +
                  "flex-col rounded-canvas border-[0.5px] border-overlay bg-chrome shadow-palette select-none " +
                  "transition-[translate,opacity] duration-180 ease-[var(--peal-ease-out)]",
                railExpanded ? "left-[88px]" : "left-[48px]",
                isPeeking
                  ? "pointer-events-auto translate-x-0 opacity-100"
                  : "pointer-events-none -translate-x-3 opacity-0",
              ),
            )
            .on("pointerenter", (event) =>
              event.pointerType === "touch" || isResizingDocument()
                ? undefined
                : SidebarMessage.PeekEntered(),
            )
            .on("pointerleave", (event) =>
              event.pointerType === "touch" ? undefined : SidebarMessage.PeekLeft(),
            )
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
                    sidebarConfig,
                    collapsedSections,
                    flushTop: true,
                    tooltipDisabled: !isPeeking,
                    onToggleSection: (section) => SidebarMessage.ToggledSection({ section }),
                    onRequestCompose: SidebarMessage.RequestedCompose(),
                    onNavigateLink: SidebarMessage.NavigatedFromPeek(),
                    headerControls: renderOptionsMenu("peek", true),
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
    const { mobileDrawerOpen, collapsedSections, sidebarConfig } = h.reads.shell;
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
                sidebarConfig,
                collapsedSections,
                onToggleSection: (section) => DrawerMessage.ToggledSection({ section }),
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

    return h.div
      .class(
        cn(
          "hidden shrink-0 items-center tablet:inline-flex",
          showDesktopExpand ? "sidebar:inline-flex" : "sidebar:hidden",
        ),
      )
      .children(
        Button(h, {
          variant: "pill-ghost",
          size: "icon-pill",
          class: "sidebar:hidden",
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
                id: EXPAND_SIDEBAR_TRIGGER_ID,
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
            .children(icon(h, Orbit, { class: "size-5" })),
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
            "border-overlay text-ink-primary shadow-glass transition-[scale] duration-150 active:scale-95",
        )
        .on("click", MobileDockMessage.RequestedCompose())
        .children(icon(h, SquarePen, { class: "size-5" })),
    );
  },
});
