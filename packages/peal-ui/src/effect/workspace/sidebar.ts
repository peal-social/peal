import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ChevronDown, Plus, Search } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiDropdownMenu } from "../overlays";
import type { MenuItemEntry } from "../overlays";
import { TooltipTrigger } from "../overlays/tooltip-trigger";
import { uiAvatar, uiKbdSequence } from "../primitives";

/**
 * Dense `28px` sidebar navigation row (`sidebarPx`): padding `0 9px 0 6px`, a
 * `6px` gap, `rounded-lg`, `small` at weight `500` in `--ink-muted`, a `14px`
 * icon; the current row takes the `--surface-3` fill and `--foreground` text.
 * Under the pointer (or `highlighted`) the fill comes at once and fades out
 * over `150ms`; the current row's fill comes and goes at once
 * (`sidebar-row-fade`). Callers set rows `1px` apart, a `29px` pitch.
 */
export const uiSidebarItem = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly href?: string;
    readonly onPress?: Msg;
    readonly icon?: IconNode;
    readonly active?: boolean;
    /**
     * Draws the row as the pointer leaves it (`data-highlighted`): the hover
     * fill and text without a pointer, for a workbench or a row a caller
     * highlights itself.
     */
    readonly highlighted?: boolean;
    readonly collapsed?: boolean;
    readonly badge?: number | string;
    readonly shortcut?: readonly string[];
    readonly className?: string;
  },
) => {
  const isActive = options.active === true;
  const isCollapsed = options.collapsed === true;
  const isHighlighted = options.highlighted === true;

  const rowClass = cx(
    "group/nav sidebar-row-fade flex h-7 w-full items-center rounded-lg text-left text-ui font-medium outline-none select-none focus-visible:ring-1 focus-visible:ring-brand-focus",
    isCollapsed ? "justify-center px-0" : "justify-between gap-1.5 pr-2.25 pl-1.5",
    isActive
      ? "bg-surface-3/90 text-foreground"
      : "text-ink-muted hover:bg-surface-2/70 hover:text-foreground data-[highlighted=true]:bg-surface-2/70 data-[highlighted=true]:text-foreground",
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
          .class("flex min-w-0 items-center gap-1.5")
          .children(
            options.icon !== undefined &&
              icon(
                h,
                options.icon,
                cx(
                  "size-3.5 shrink-0",
                  isActive
                    ? "text-foreground"
                    : "text-ink-tertiary group-hover/nav:text-ink-muted group-data-[highlighted=true]/nav:text-ink-muted",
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
                .class("hidden shrink-0 sidebar:group-hover/nav:inline-flex")
                .children(uiKbdSequence(h, options.shortcut))
            : false,
      ];

  // Collapsed, the row is an icon: a tooltip names it, with its keys.
  if (isCollapsed) {
    return TooltipTrigger(h, {
      key: `sidebar-item-${options.href ?? options.label}`,
      onEmit: { Pressed: () => options.onPress },
      props: {
        active: isActive,
        current: isActive && options.href !== undefined,
        highlighted: isHighlighted,
        className: cx(options.href === undefined && "cursor-pointer", rowClass),
        label: options.label,
        side: "right",
        slot: "sidebar-item",
        wrapperClassName: "flex w-full",
        ...(options.href !== undefined ? { href: options.href } : {}),
        ...(options.shortcut !== undefined && options.shortcut.length > 0
          ? { shortcut: options.shortcut }
          : {}),
      },
      slots: { content: inner },
    });
  }

  if (options.href !== undefined) {
    const link = h.a
      .attrs({
        ...(isActive ? { "aria-current": "page" } : {}),
        "data-active": isActive ? "true" : "false",
        ...(isHighlighted ? { "data-highlighted": "true" } : {}),
        "data-slot": "sidebar-item",
        href: options.href,
      })
      .class(rowClass);

    if (options.onPress !== undefined) {
      return link.on("click", () => options.onPress).children(inner);
    }

    return link.children(inner);
  }

  return h.button
    .attrs({
      "data-active": isActive ? "true" : "false",
      ...(isHighlighted ? { "data-highlighted": "true" } : {}),
      "data-slot": "sidebar-item",
      type: "button",
    })
    .class(cx("cursor-pointer", rowClass))
    .on("click", () => options.onPress)
    .children(inner);
};

/**
 * A sidebar section: a `28px` heading padded `0 4px`, `mini` at weight `500`
 * in `--ink-muted`, `8px` below what comes before it, then its rows `1px`
 * apart. Collapsed to the icon rail, the heading hides and the rows stay.
 */
export const uiSidebarSection = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly collapsed?: boolean;
    readonly className?: string;
    readonly children?: View.Input<Msg, R>;
  },
) =>
  h.div
    .attr("data-slot", "sidebar-section")
    .class(cx("mt-2 flex flex-col gap-px first:mt-0", options.className))
    .children(
      options.collapsed !== true &&
        h.div
          .class("flex h-7 min-w-0 items-center px-1 text-ui-xs font-medium text-ink-muted")
          .children(h.span.class("truncate").children(options.title)),
      options.children,
    );

export interface WorkspaceOption {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
}

/**
 * Top-of-rail workspace switcher + compact `28×28` circular Search and
 * Create triggers, whose tooltips show the keys the caller passes.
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
    /**
     * Keys the search tooltip shows, such as `["⌘", "K"]`, built from the
     * app's keymap so the tooltip never names keys that do nothing; also the
     * trigger's `aria-keyshortcuts`.
     */
    readonly searchShortcut: readonly string[];
    /** Keys the create tooltip shows, such as `["C"]`, from the same keymap. */
    readonly newActionShortcut: readonly string[];
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelectWorkspace: (workspaceId: string) => Msg;
    readonly onCreateWorkspace?: Msg;
    readonly onOpenCommand?: Msg;
    readonly onNewAction?: Msg;
  },
) => {
  const isCollapsed = options.collapsed === true;
  const menuItems: MenuItemEntry[] = [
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
        .children((Array.from(options.currentName.trim())[0] ?? "P").toUpperCase()),
      !isCollapsed && h.span.class("truncate").children(options.currentName),
      !isCollapsed && icon(h, ChevronDown, "size-3 shrink-0 text-ink-tertiary"),
    );

  return h.div
    .attr("data-slot", "sidebar-header")
    .class(
      cx(
        "flex h-(--workspace-header-height) shrink-0 items-center gap-1 px-0.5",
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
          "inline-flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-card text-ui font-medium text-foreground outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-surface-2 aria-expanded:bg-surface-2 focus-visible:ring-1 focus-visible:ring-brand-focus",
          isCollapsed ? "w-full justify-center px-0" : "px-1.5",
        ),
        wrapperClassName: isCollapsed ? "w-full" : "min-w-0 flex-1",
      }),
      !isCollapsed &&
        h.div.class("flex shrink-0 items-center gap-1").children(
          options.onOpenCommand !== undefined &&
            TooltipTrigger(h, {
              key: `${options.key}-search`,
              onEmit: { Pressed: () => options.onOpenCommand },
              props: {
                className:
                  "inline-grid size-7 cursor-pointer place-items-center rounded-full text-ink-tertiary outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-surface-2 hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
                label: options.searchLabel ?? "Command menu",
                shortcut: options.searchShortcut,
                slot: "sidebar-search-trigger",
              },
              slots: { content: icon(h, Search, "size-3.5") },
            }),
          options.onNewAction !== undefined &&
            TooltipTrigger(h, {
              key: `${options.key}-create`,
              onEmit: { Pressed: () => options.onNewAction },
              props: {
                className:
                  "inline-grid size-7 cursor-pointer place-items-center rounded-full bg-surface-2/85 text-ink-muted outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-surface-3 hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
                label: options.newActionLabel ?? "New",
                shortcut: options.newActionShortcut,
                slot: "sidebar-create-trigger",
              },
              slots: { content: icon(h, Plus, "size-3.5") },
            }),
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
    readonly items: readonly MenuItemEntry[];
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
            h.span.class("truncate text-ui-xs font-medium text-ink-muted").children(options.name),
          ),
      !isCollapsed &&
        options.unreadBadge !== undefined &&
        options.unreadBadge > 0 &&
        h.span
          .class("shrink-0 font-mono text-ui-xs tabular-nums text-brand-text")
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
      "flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg text-left outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-surface-2/70 aria-expanded:bg-surface-2/70 focus-visible:ring-1 focus-visible:ring-brand-focus",
      isCollapsed ? "justify-center px-0" : "px-1.5",
    ),
    wrapperClassName: "w-full",
  });
};
