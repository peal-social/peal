import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ChevronDown, ChevronLeft, Plus, Search } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiDropdownMenu } from "../overlays";
import type { MenuItemEntry } from "../overlays";
import { TooltipTrigger } from "../overlays/tooltip-trigger";
import { uiAvatar, uiKbdSequence, uiSearchField } from "../primitives";

/**
 * Dense `28px` sidebar navigation row (`sidebarPx`): padding `0 9px 0 6px`, a
 * `6px` gap, `rounded-lg`, `small` at weight `500` in `--ink-muted`, a `14px`
 * icon; the current row takes the `--surface-3` fill and `--foreground` text.
 * Under the pointer (or `highlighted`) the fill comes at once and fades out
 * over `150ms`; the current row's fill comes and goes at once
 * (`sidebar-row-fade`). Callers set rows `1px` apart, a `29px` pitch. The
 * settings sidebar's rows (`variant: "settings"`, `settingsSidebarPx.row`)
 * are padded `0 9px 0 11px` with an `8px` gap, at weight `450`.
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
    readonly variant?: "default" | "settings";
    readonly className?: string;
  },
) => {
  const isActive = options.active === true;
  const isCollapsed = options.collapsed === true;
  const isHighlighted = options.highlighted === true;
  const isSettings = options.variant === "settings";

  const rowClass = cx(
    "group/nav sidebar-row-fade flex h-7 w-full items-center rounded-lg text-left text-ui outline-none select-none focus-visible:ring-1 focus-visible:ring-brand-focus",
    isSettings ? "font-normal" : "font-medium",
    isCollapsed
      ? "justify-center px-0"
      : cx("justify-between gap-1.5 pr-2.25", isSettings ? "pl-2.75" : "pl-1.5"),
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
          .class(cx("flex min-w-0 items-center", isSettings ? "gap-2" : "gap-1.5"))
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
    /**
     * The settings sidebar's group (`settingsSidebarPx`): `14px` below what
     * comes before it, the first group too; a `22px` heading, `small` at
     * weight `500` in `--ink-muted` on its line at the top, padded `0 10px`.
     */
    readonly variant?: "default" | "settings";
    readonly key?: string;
    readonly className?: string;
    readonly children?: View.Input<Msg, R>;
  },
) => {
  const isSettings = options.variant === "settings";
  const section = options.key === undefined ? h.div : h.div.key(options.key);

  return section
    .attr("data-slot", "sidebar-section")
    .class(cx("flex flex-col gap-px", isSettings ? "mt-3.5" : "mt-2 first:mt-0", options.className))
    .children(
      options.collapsed !== true &&
        h.div
          .class(
            isSettings
              ? "flex h-5.5 min-w-0 items-start px-2.5 text-ui font-medium text-ink-muted"
              : "flex h-7 min-w-0 items-center px-1 text-ui-xs font-medium text-ink-muted",
          )
          .children(h.span.class("truncate").children(options.title)),
      options.children,
    );
};

/** A page the settings sidebar links to, its label already in the page's language. */
export interface SettingsSidebarItem {
  readonly label: string;
  readonly href: string;
  readonly icon: IconNode;
  readonly active: boolean;
  readonly badge?: number;
}

/** A group of the settings sidebar, `title` null for a group without a heading. */
export interface SettingsSidebarGroup {
  readonly key: string;
  readonly title: string | null;
  readonly items: readonly SettingsSidebarItem[];
}

// Lower case, without accents, so "reponses" finds "Réponses".
const foldedOf = (text: string): string =>
  text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

/**
 * The groups with only the items whose label holds the query (case and
 * accents aside, spaces around it trimmed), and without the groups left
 * empty. An empty query keeps every item.
 */
export const filterSettingsSidebarGroups = (
  groups: readonly SettingsSidebarGroup[],
  query: string,
): readonly SettingsSidebarGroup[] => {
  const folded = foldedOf(query.trim());

  if (folded === "") {
    return groups;
  }

  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => foldedOf(item.label).includes(folded)),
    }))
    .filter((group) => group.items.length > 0);
};

/**
 * The settings sidebar (DESIGN.md, Workspace Geometry: Settings sidebar),
 * which takes the workspace sidebar's place on every settings page: a `28px`
 * "Back to app" pill, `16px` from the rail's top and start; `12px` under it
 * the raised search field, across the rail, which filters the pages by their
 * label as one types (Escape clears it); then the groups of pages, each row
 * with its icon. A query that matches nothing leaves a text-only line with
 * the query, and a polite live region says a fixed line, without it, once. Collapsed to the icon
 * rail, the pill is a chevron with a tooltip, the search hides, and each page
 * is its icon. Takes pre-localized, permission-filtered groups, so no English
 * string lives here.
 */
export const uiSettingsSidebar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly backHref: string;
    readonly backLabel: string;
    readonly query: string;
    readonly onQueryChange: (query: string) => Msg;
    readonly searchLabel: string;
    readonly searchPlaceholder: string;
    /** What the sidebar shows when no page matches the query, with the query. */
    readonly emptyText: string;
    /**
     * What the live region says then, without the query, so it speaks once
     * when the last page goes rather than at every key.
     */
    readonly emptyAnnouncement: string;
    readonly groups: readonly SettingsSidebarGroup[];
    readonly collapsed?: boolean;
    /** Drawn in the groups' place while the member's permissions load. */
    readonly pending?: View.Input<Msg>;
    /** Sent with every link, such as the drawer's close. */
    readonly onNavigate?: Msg;
  },
) => {
  const isCollapsed = options.collapsed === true;
  const query = isCollapsed ? "" : options.query;
  const groups = filterSettingsSidebarGroups(options.groups, query);
  const noMatch = options.pending === undefined && groups.length === 0;
  const onPress = options.onNavigate === undefined ? {} : { onPress: options.onNavigate };

  const back = isCollapsed
    ? uiSidebarItem(h, {
        collapsed: true,
        href: options.backHref,
        icon: ChevronLeft,
        label: options.backLabel,
        ...onPress,
      })
    : (() => {
        const link = h.a
          .attrs({ "data-slot": "settings-back", href: options.backHref })
          .class(
            "inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 self-start rounded-full pr-3 pl-1.5 text-ui font-medium text-ink-muted outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
          );

        return (
          options.onNavigate === undefined ? link : link.on("click", () => options.onNavigate)
        ).children(
          icon(h, ChevronLeft, "size-3.5 shrink-0"),
          h.span.class("truncate").children(options.backLabel),
        );
      })();

  return h.div
    .attr("data-slot", "settings-sidebar")
    .class("flex min-h-0 flex-1 flex-col")
    .children(
      h.div.class(isCollapsed ? "flex flex-col pt-2" : "flex flex-col pt-2 pl-1").children(back),
      !isCollapsed &&
        uiSearchField(h, {
          ariaLabel: options.searchLabel,
          className: "mt-3 w-full shrink-0",
          clearOnEscape: true,
          onUpdate: options.onQueryChange,
          placeholder: options.searchPlaceholder,
          size: "raised",
          value: options.query,
        }),
      h.div
        .attr("data-slot", "settings-sidebar-list")
        .class("flex min-h-0 flex-1 flex-col overflow-y-auto")
        .children(
          options.pending !== undefined
            ? options.pending
            : groups.map((group) =>
                uiSidebarSection(h, {
                  children: group.items.map((item) =>
                    uiSidebarItem(h, {
                      active: item.active,
                      ...(item.badge !== undefined && item.badge > 0 ? { badge: item.badge } : {}),
                      collapsed: isCollapsed,
                      href: item.href,
                      icon: item.icon,
                      label: item.label,
                      variant: "settings",
                      ...onPress,
                    }),
                  ),
                  collapsed: isCollapsed || group.title === null,
                  key: group.key,
                  title: group.title ?? "",
                  variant: "settings",
                }),
              ),
          // The list empty state's line (DESIGN.md, Empty states) as a
          // paragraph, since it comes before the page's h1; the live region,
          // always in the page, says a fixed line once when the last page
          // goes (WCAG 4.1.3), so typing on doesn't repeat it.
          noMatch &&
            h.p
              .attrs({ "aria-hidden": "true", "data-slot": "settings-sidebar-empty" })
              .class(
                "px-6 py-8 text-center text-ui leading-copy font-normal text-balance text-muted-foreground",
              )
              .children(options.emptyText),
          h.p
            .attrs({ "aria-live": "polite", "data-slot": "settings-sidebar-status" })
            .class("sr-only")
            .children(noMatch ? options.emptyAnnouncement : ""),
        ),
    );
};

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
