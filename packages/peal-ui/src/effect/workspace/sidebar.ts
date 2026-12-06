import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ChevronDown, Plus, Search } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiDropdownMenu } from "../overlays";
import type { MenuEntry } from "../overlays";
import { uiAvatar, uiKbdSequence } from "../primitives";

/**
 * Dense `28px` sidebar navigation row (`padding: 0 7px`, `gap: 8px`, `rounded-lg`,
 * `13px` / `font-medium`, `14px` icon, instant `--surface-3` active fill).
 */
export const uiSidebarItem = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly href?: string;
    readonly onPress?: Msg;
    readonly icon?: IconNode;
    readonly active?: boolean;
    readonly collapsed?: boolean;
    readonly badge?: number | string;
    readonly shortcut?: readonly string[];
    readonly className?: string;
  },
) => {
  const isActive = options.active === true;
  const isCollapsed = options.collapsed === true;

  const rowClass = cx(
    "group/nav flex h-7 w-full items-center rounded-lg text-left text-xs font-medium outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50",
    isCollapsed ? "justify-center px-0" : "justify-between gap-2 px-2",
    isActive
      ? "bg-surface-3 text-foreground"
      : "text-ink-muted hover:bg-surface-2 hover:text-foreground",
    options.className,
  );

  const inner: View.Children<Msg, never> = isCollapsed
    ? [
        options.icon !== undefined
          ? icon(h, options.icon, "size-3.5 shrink-0")
          : h.span.children(options.label.slice(0, 1)),
      ]
    : [
        h.span
          .class("flex min-w-0 items-center gap-2")
          .children(
            options.icon !== undefined &&
              icon(
                h,
                options.icon,
                cx(
                  "size-3.5 shrink-0",
                  isActive ? "text-foreground" : "text-ink-tertiary group-hover/nav:text-ink-muted",
                ),
              ),
            h.span.class("truncate").children(options.label),
          ),
        options.badge !== undefined
          ? h.span
              .class("shrink-0 font-mono text-xs tabular-nums text-ink-tertiary")
              .children(String(options.badge))
          : options.shortcut !== undefined && options.shortcut.length > 0
            ? h.span
                .class("hidden shrink-0 group-hover/nav:inline-flex")
                .children(uiKbdSequence(h, options.shortcut))
            : false,
      ];

  if (options.href !== undefined) {
    return h.a
      .attrs({
        ...(isActive ? { "aria-current": "page" } : {}),
        "data-active": isActive ? "true" : "false",
        "data-slot": "sidebar-item",
        href: options.href,
        ...(isCollapsed ? { title: options.label } : {}),
      })
      .class(rowClass)
      .children(inner);
  }

  return h.button
    .attrs({
      "data-active": isActive ? "true" : "false",
      "data-slot": "sidebar-item",
      ...(isCollapsed ? { title: options.label } : {}),
      type: "button",
    })
    .class(cx("cursor-pointer", rowClass))
    .on("click", () => options.onPress)
    .children(inner);
};

/** Compact `24px` sidebar section heading + grouped items. */
export const uiSidebarSection = <Msg, C extends View.Input<Msg, any> = undefined>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly collapsed?: boolean;
    readonly className?: string;
    readonly children?: C;
  },
) =>
  h.div
    .attr("data-slot", "sidebar-section")
    .class(cx("flex flex-col gap-0.5", options.className))
    .children(
      options.collapsed !== true &&
        h.div
          .class("flex h-6 items-center px-2 text-xs font-medium text-ink-tertiary")
          .children(options.title),
      options.children,
    );

export interface WorkspaceOption {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
}

/**
 * Top-of-rail workspace switcher + compact `28×28` circular Search (`⌘K`) and
 * Create (`C`) triggers.
 */
export const uiWorkspaceSwitcher = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly currentName: string;
    readonly workspaces: readonly WorkspaceOption[];
    readonly collapsed?: boolean;
    readonly createLabel?: string;
    readonly searchLabel?: string;
    readonly newActionLabel?: string;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelectWorkspace: (workspaceId: string) => Msg;
    readonly onCreateWorkspace?: Msg;
    readonly onOpenCommand?: Msg;
    readonly onNewAction?: Msg;
  },
) => {
  const isCollapsed = options.collapsed === true;
  const menuItems: MenuEntry[] = [
    ...options.workspaces.map((ws) => ({
      checked: ws.active,
      label: ws.name,
      value: `ws:${ws.id}`,
    })),
    ...(options.onCreateWorkspace !== undefined
      ? [{ label: options.createLabel ?? "Create workspace", value: "ws:__create__" }]
      : []),
  ];

  const triggerContent = h.span
    .attr("data-slot", "workspace-switcher-label")
    .class("inline-flex min-w-0 items-center gap-1.5")
    .children(
      h.span
        .class(
          "inline-grid size-4.5 shrink-0 place-items-center rounded-sm bg-brand text-xs font-semibold text-white",
        )
        .children(options.currentName.trim().slice(0, 1).toUpperCase() || "P"),
      !isCollapsed && h.span.class("truncate").children(options.currentName),
      !isCollapsed && icon(h, ChevronDown, "size-3 shrink-0 text-ink-tertiary"),
    );

  return h.div
    .attr("data-slot", "sidebar-header")
    .class(
      cx(
        "flex h-9 shrink-0 items-center gap-1 px-0.5",
        isCollapsed ? "justify-center" : "justify-between",
      ),
    )
    .children(
      uiDropdownMenu(h, {
        align: "start",
        items: menuItems,
        key: options.key,
        onClose: options.onClose,
        onOpen: options.onOpen,
        onSelect: (id) => {
          if (id === "ws:__create__" && options.onCreateWorkspace !== undefined) {
            return options.onCreateWorkspace;
          }

          return options.onSelectWorkspace(id.slice(3));
        },
        open: options.open,
        side: "bottom",
        trigger: triggerContent,
        triggerAriaLabel: options.currentName,
        triggerClassName: cx(
          "inline-flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 text-sm font-semibold text-foreground outline-none transition-colors hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring/50",
          isCollapsed && "w-full justify-center px-0",
        ),
      }),
      !isCollapsed &&
        h.div.class("flex shrink-0 items-center gap-1").children(
          options.onOpenCommand !== undefined &&
            h.button
              .attrs({
                "aria-label": options.searchLabel ?? "Command menu",
                "data-slot": "sidebar-search-trigger",
                title: options.searchLabel ?? "Command menu (⌘K)",
                type: "button",
              })
              .class(
                "inline-grid size-7 cursor-pointer place-items-center rounded-full text-ink-tertiary outline-none transition-colors hover:bg-surface-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
              )
              .on("click", () => options.onOpenCommand)
              .children(icon(h, Search, "size-3.5")),
          options.onNewAction !== undefined &&
            h.button
              .attrs({
                "aria-label": options.newActionLabel ?? "New",
                "data-slot": "sidebar-create-trigger",
                title: options.newActionLabel ?? "New (C)",
                type: "button",
              })
              .class(
                "inline-grid size-7 cursor-pointer place-items-center rounded-full border border-border bg-surface-1 text-foreground outline-none transition-colors hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring/50",
              )
              .on("click", () => options.onNewAction)
              .children(icon(h, Plus, "size-3.5")),
        ),
    );
};

/**
 * Consolidated sidebar-footer account menu replacing crowded bottom bars.
 */
export const uiAccountMenu = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly name: string;
    readonly subtitle?: string;
    readonly avatarUrl?: string | null;
    readonly collapsed?: boolean;
    readonly unreadBadge?: number;
    readonly items: readonly MenuEntry[];
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelect: (id: string) => Msg;
  },
) => {
  const isCollapsed = options.collapsed === true;

  const initials =
    options.name
      .trim()
      .split(/\s+/u)
      .filter((part) => part.length > 0)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "P";

  const triggerContent = h.span
    .attr("data-slot", "account-menu-content")
    .class(cx("flex w-full min-w-0 items-center gap-2", isCollapsed && "justify-center"))
    .children(
      uiAvatar(h, {
        alt: options.name,
        fallback: initials,
        key: `${options.key}-avatar`,
        size: "sm",
        ...(options.avatarUrl !== undefined ? { src: options.avatarUrl } : {}),
      }),
      !isCollapsed &&
        h.div
          .class("flex min-w-0 flex-1 flex-col")
          .children(
            h.span.class("truncate text-xs font-medium text-foreground").children(options.name),
            options.subtitle !== undefined &&
              h.span.class("truncate text-xs text-ink-tertiary").children(options.subtitle),
          ),
      !isCollapsed &&
        options.unreadBadge !== undefined &&
        options.unreadBadge > 0 &&
        h.span
          .class(
            "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-brand px-1 font-mono text-xs tabular-nums text-white",
          )
          .children(String(options.unreadBadge)),
    );

  return uiDropdownMenu(h, {
    align: "start",
    items: options.items,
    key: options.key,
    onClose: options.onClose,
    onOpen: options.onOpen,
    onSelect: options.onSelect,
    open: options.open,
    side: "top",
    trigger: triggerContent,
    triggerAriaLabel: options.name,
    triggerClassName: cx(
      "flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring/50",
      isCollapsed && "justify-center px-0",
    ),
  });
};
