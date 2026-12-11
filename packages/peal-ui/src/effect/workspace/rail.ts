import type { Renderer, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiIconMenu, uiTooltip } from "../overlays";
import type { MenuItemEntry } from "../overlays";
import { TooltipTrigger } from "../overlays/tooltip-trigger";
import { uiAvatar, uiSkeleton } from "../primitives";

// The rail's square controls (DESIGN.md, Workspace Geometry: Rail): 32px,
// radius 8, a 14px icon in --ink-tertiary, the --control-hover tint under
// the pointer and the --control-pressed fill while current or open, fading
// over 150ms. On coarse pointers globals.css takes them to 44px.
const railControlClass =
  "inline-grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-ink-tertiary outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus aria-expanded:bg-control-pressed aria-expanded:text-foreground";

/**
 * One item of the icon rail: a `32px` square link or button with its `14px`
 * icon, named by `label` (its accessible name and its tooltip, at the rail's
 * end side, with the keys that reach it). The link to the context open is
 * `aria-current="true"` (it marks the context, not the page) with the
 * `--control-pressed` fill.
 */
export const uiRailItem = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly icon: IconNode;
    readonly href?: string;
    readonly onPress?: Msg;
    readonly current?: boolean;
    /** Keys the tooltip shows, such as `["G", "I"]`; a chord is also `aria-keyshortcuts`. */
    readonly shortcut?: readonly string[];
    /** Drawn after the icon at its top end, such as an unread count's dot. */
    readonly dot?: boolean;
  },
) => {
  const isCurrent = options.current === true;

  return TooltipTrigger(h, {
    key: options.key,
    onEmit: { Pressed: () => options.onPress },
    props: {
      active: isCurrent,
      className: cx(
        railControlClass,
        "relative",
        isCurrent && "bg-control-pressed text-foreground hover:bg-control-pressed",
      ),
      current: isCurrent && options.href !== undefined,
      currentToken: "true",
      label: options.label,
      side: "right",
      slot: "rail-item",
      ...(options.href !== undefined ? { href: options.href } : {}),
      ...(options.shortcut !== undefined && options.shortcut.length > 0
        ? { shortcut: options.shortcut }
        : {}),
    },
    slots: {
      content: [
        icon(h, options.icon, "size-3.5"),
        options.dot === true &&
          h.span
            .attrs({ "aria-hidden": "true", "data-slot": "rail-item-dot" })
            .class("absolute top-1 right-1 size-1.5 rounded-full bg-brand"),
      ],
    },
  });
};

/**
 * A `32px` placeholder holding an item's place while the member's
 * permissions load, so the items under it don't move when it comes.
 */
export const uiRailItemPlaceholder = <Msg>(h: Html.H<Msg>, key: string) =>
  h.span
    .key(key)
    .attrs({ "aria-hidden": "true", "data-slot": "rail-item-placeholder" })
    .class("inline-grid size-8 shrink-0 place-items-center")
    .children(uiSkeleton(h, "size-3.5 rounded-sm"));

/** A workspace the switcher lists. */
export interface RailWorkspace {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
}

/** The first letter of a name, upper case, for a workspace's mark. */
export const markLetterOf = (name: string): string =>
  (Array.from(name.trim())[0] ?? "P").toUpperCase();

/**
 * The workspace switcher at the rail's top: the workspace's `24px` mark (its
 * first letter on `--brand`) in a `38×32` button, radius `8px`, named by the
 * workspace. It opens the workspaces as a menu at its end side, the current
 * one checked, then "New workspace".
 */
export const uiRailSwitcher = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly currentName: string;
    readonly workspaces: readonly RailWorkspace[];
    readonly createLabel: string;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelectWorkspace: (workspaceId: string) => Msg;
    readonly onCreateWorkspace?: Msg;
    /** The tooltip, such as "Northwind Studio — Switch workspace". */
    readonly tooltipLabel: string;
    readonly tooltipOpen: boolean;
    readonly onTooltipOpen: () => Msg;
    readonly onTooltipClose: () => Msg;
  },
) => {
  const items: MenuItemEntry[] = [
    ...options.workspaces.map((ws) => ({
      checked: ws.active,
      label: ws.name,
      value: `ws:${ws.id}`,
    })),
    ...(options.onCreateWorkspace !== undefined
      ? [{ label: options.createLabel, separatorBefore: true, value: "ws:__create__" }]
      : []),
  ];

  return h.div.attr("data-slot", "rail-switcher").children(
    uiIconMenu(h, {
      align: "start",
      ariaLabel: options.currentName,
      icon: h.span
        .attr("aria-hidden", "true")
        .class(
          "inline-grid size-6 place-items-center rounded-md bg-brand text-ui-xs font-semibold text-white",
        )
        .children(markLetterOf(options.currentName)),
      items,
      key: options.key,
      label: options.tooltipLabel,
      onClose: options.onClose,
      onOpen: options.onOpen,
      onSelect: (value) =>
        value === "ws:__create__" && options.onCreateWorkspace !== undefined
          ? options.onCreateWorkspace
          : options.onSelectWorkspace(value.slice(3)),
      onTooltipClose: options.onTooltipClose,
      onTooltipOpen: options.onTooltipOpen,
      open: options.open,
      side: "right",
      tooltipOpen: options.tooltipOpen,
      tooltipSide: "right",
      triggerClassName:
        "inline-grid h-8 w-9.5 cursor-pointer place-items-center rounded-lg outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover aria-expanded:bg-control-pressed focus-visible:ring-1 focus-visible:ring-brand-focus",
    }),
  );
};

/** The initials of a name, at most two, for an avatar without a picture. */
export const initialsOf = (name: string): string =>
  name
    .trim()
    .split(/\s+/u)
    .filter((part) => part.length > 0)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "P";

/**
 * The account at the rail's foot: the person's `24px` avatar in a `32px`
 * round button named by them, opening the account menu (what the sidebar's
 * footer held: Settings, the other mode, the staff console, the theme, the
 * person's pages, Sign out) at its end side, aligned to its bottom. A `6px`
 * `--brand` dot at its top end corner says notifications are unread.
 */
export const uiRailAccount = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly name: string;
    readonly avatarUrl?: string | null;
    readonly unread?: boolean;
    readonly items: readonly MenuItemEntry[];
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelect: (value: string) => Msg;
    /** The tooltip, such as "Account of Alex Martin, 3 unread notifications". */
    readonly tooltipLabel: string;
    readonly tooltipOpen: boolean;
    readonly onTooltipOpen: () => Msg;
    readonly onTooltipClose: () => Msg;
  },
) =>
  h.div.attr("data-slot", "rail-account").children(
    uiIconMenu(h, {
      align: "end",
      ariaLabel: options.name,
      icon: h.span.class("contents").children(
        uiAvatar(h, {
          alt: "",
          fallback: initialsOf(options.name),
          key: `${options.key}-avatar`,
          size: "sm",
          ...(options.avatarUrl !== undefined ? { src: options.avatarUrl } : {}),
        }),
        options.unread === true &&
          h.span
            .attrs({ "aria-hidden": "true", "data-slot": "rail-account-dot" })
            .class("absolute top-0.5 right-0.5 size-1.5 rounded-full bg-brand"),
      ),
      items: options.items,
      key: options.key,
      label: options.tooltipLabel,
      onClose: options.onClose,
      onOpen: options.onOpen,
      onSelect: options.onSelect,
      onTooltipClose: options.onTooltipClose,
      onTooltipOpen: options.onTooltipOpen,
      open: options.open,
      side: "right",
      tooltipOpen: options.tooltipOpen,
      tooltipSide: "right",
      triggerClassName:
        "relative inline-grid size-8 cursor-pointer place-items-center rounded-full outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover aria-expanded:bg-control-pressed focus-visible:ring-1 focus-visible:ring-brand-focus",
    }),
  );

/**
 * The icon rail (DESIGN.md, Workspace Geometry: Rail): a `nav` landmark,
 * `48px` wide on the canvas with a `1px` hairline on its end edge, the
 * switcher at its top, the items under it on a `38px` pitch and the foot
 * (Help, the account) at its bottom. Its controls are in the Tab order, top
 * to bottom (INTERACTIONS.md, Rail). Below `640px` it hides: the bottom tab
 * bar takes its place.
 */
export const uiRail = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly switcher?: View.Input<Msg, R>;
    readonly items: View.Input<Msg, R>;
    readonly foot?: View.Input<Msg, R>;
    readonly className?: string;
  },
) =>
  h.nav
    .attrs({ "aria-label": options.label, "data-slot": "app-rail" })
    .class(
      cx("hairline-r hidden w-12 shrink-0 flex-col pt-3.5 pb-0.75 pl-2 sm:flex", options.className),
    )
    .children(
      options.switcher !== undefined &&
        h.div.class("flex shrink-0 flex-col items-start").children(options.switcher),
      h.div
        .attr("data-slot", "app-rail-items")
        .class("mt-3.25 flex shrink-0 flex-col items-start gap-1.5")
        .children(options.items),
      h.div
        .attr("data-slot", "app-rail-foot")
        .class("mt-auto flex shrink-0 flex-col items-start gap-1.5")
        .children(options.foot),
    );

/**
 * The contextual sidebar's header row (DESIGN.md, Workspace Geometry:
 * Contextual sidebar): `28px` tall, padded `20px` at the start and `12px` at
 * the end, the context's title in `small` at weight `500`, its ⋯ menu right
 * after it, and its actions (`28px` icon buttons) at the end.
 */
export const uiContextHeader = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly menu?: View.Input<Msg, R>;
    readonly actions?: View.Input<Msg, R>;
  },
) =>
  h.div
    .attr("data-slot", "context-header")
    .class("flex h-7 shrink-0 items-center gap-1 pr-3 pl-5")
    .children(
      // Text, not a heading: it comes before the page's h1.
      h.span
        .attr("data-slot", "context-title")
        .class("min-w-0 truncate text-ui font-medium text-foreground")
        .children(options.title),
      options.menu,
      options.actions !== undefined &&
        h.div
          .attr("data-slot", "context-actions")
          .class("ml-auto flex shrink-0 items-center gap-1")
          .children(options.actions),
    );

/**
 * A context's own list in the contextual sidebar (DESIGN.md, Contextual
 * sidebar: Inbox and Agent), drawn by the page that holds its state:
 * - `sidebar`: the header row `16px` from the top (`uiContextHeader`: the
 *   title, its ⋯ menu, its actions), then, padded `26px 12px 0`, what stays
 *   above the rows (`toolbar`, such as the inbox's views) and `8px` under it
 *   the rows' scroller, so only the rows scroll
 * - `drawer` (`880px` and narrower): no header row, the drawer has the
 *   title; the actions end a `28px` row at the top, then the toolbar and
 *   the rows
 */
export const uiContextList = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly surface: "sidebar" | "drawer";
    readonly title: string;
    readonly menu?: View.Input<Msg, R>;
    readonly actions?: View.Input<Msg, R>;
    readonly toolbar?: View.Input<Msg, R>;
    /**
     * `"rows"`: the body draws rows that own their own horizontal highlight
     * inset (`uiDataList`), so `context-list-scroll` omits the sidebar's `px-3`
     * instead of double-insetting them.
     */
    readonly bodyInset?: "default" | "rows";
    readonly body: View.Input<Msg, R>;
  },
) => {
  const isSidebar = options.surface === "sidebar";
  const padScroll = isSidebar && options.bodyInset !== "rows";

  return h.div
    .attrs({ "data-slot": "context-list", "data-surface": options.surface })
    .class(cx("flex min-h-0 flex-1 flex-col", isSidebar && "pt-4"))
    .children(
      isSidebar
        ? uiContextHeader(h, {
            title: options.title,
            ...(options.menu !== undefined ? { menu: options.menu } : {}),
            ...(options.actions !== undefined ? { actions: options.actions } : {}),
          })
        : options.actions !== undefined &&
            h.div
              .attr("data-slot", "context-actions")
              .class("flex h-7 shrink-0 items-center justify-end gap-1")
              .children(options.actions),
      h.div.class(cx("flex min-h-0 flex-1 flex-col gap-2", isSidebar && "pt-6.5")).children(
        options.toolbar !== undefined &&
          h.div
            .attr("data-slot", "context-toolbar")
            .class(cx("shrink-0", isSidebar && (options.bodyInset === "rows" ? "px-2" : "px-3")))
            .children(options.toolbar),
        h.div
          .attr("data-slot", "context-list-scroll")
          .class(cx("min-h-0 flex-1 overflow-y-auto", padScroll && "px-3"))
          .children(options.body),
      ),
    );
};

const contextComposeClass =
  "inline-grid size-7 cursor-pointer place-items-center rounded-full bg-card text-foreground shadow-control-ring outline-none transition-[background-color,box-shadow] duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:shadow-control-ring-pressed focus-visible:ring-1 focus-visible:ring-brand-focus";

/**
 * The context's compose action in its header: a `28px` round icon button
 * with a `1px` ring (the outline control's shadow), its icon in
 * `--foreground`, named by `label` in a tooltip with its keys.
 */
export const uiContextCompose = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly icon: IconNode;
    readonly onPress: Msg;
    readonly shortcut?: readonly string[];
    /** When given with `tooltipOpen` / `onTooltipOpen` / `onTooltipClose`, attaches a ref so the caller can focus the button. */
    readonly ref?: Renderer.Ref<HTMLButtonElement>;
    readonly tooltipOpen?: boolean;
    readonly onTooltipOpen?: () => Msg;
    readonly onTooltipClose?: () => Msg;
  },
) => {
  if (
    options.ref !== undefined &&
    options.tooltipOpen !== undefined &&
    options.onTooltipOpen !== undefined &&
    options.onTooltipClose !== undefined
  ) {
    return uiTooltip(h, {
      key: options.key,
      label: options.label,
      onClose: options.onTooltipClose,
      onOpen: options.onTooltipOpen,
      onPress: () => options.onPress,
      open: options.tooltipOpen,
      ...(options.shortcut !== undefined && options.shortcut.length > 0
        ? { shortcut: options.shortcut }
        : {}),
      side: "bottom",
      trigger: icon(h, options.icon, "size-3.5"),
      triggerClassName: contextComposeClass,
      triggerRef: options.ref,
      triggerSlot: "context-compose",
    });
  }

  return TooltipTrigger(h, {
    key: options.key,
    onEmit: { Pressed: () => options.onPress },
    props: {
      className: contextComposeClass,
      label: options.label,
      side: "bottom",
      slot: "context-compose",
      ...(options.shortcut !== undefined && options.shortcut.length > 0
        ? { shortcut: options.shortcut }
        : {}),
    },
    slots: { content: icon(h, options.icon, "size-3.5") },
  });
};

/** One item of the bottom tab bar. */
export interface BottomBarItem<Msg> {
  readonly key: string;
  readonly label: string;
  readonly icon: IconNode;
  readonly href?: string;
  readonly onPress?: Msg;
  readonly current?: boolean;
  /** The item opens a sheet: `aria-haspopup="dialog"`, `aria-expanded`. */
  readonly expanded?: boolean;
  /** A `6px` `--brand` dot at the icon's top end, such as unread notifications. */
  readonly dot?: boolean;
}

/**
 * The bottom tab bar below `640px` (DESIGN.md, Breakpoints): a floating
 * `nav` landmark `56px` tall, radius `28px`, on `--popover` with a hairline
 * and the overlay shadow, `12px` from the start and the bottom (above the
 * safe area), as wide as the window less `88px`; its items share its width,
 * `48px` tall pills with a `20px` icon, named by their label, the current
 * one `aria-current="true"` on the `--control-pressed` fill. `8px` after it
 * the round `56px` compose button, with the same surface. From `640px` up
 * it hides: the rail is there.
 */
export const uiBottomBar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly items: readonly BottomBarItem<Msg>[];
    readonly compose?: {
      readonly label: string;
      readonly icon: IconNode;
      readonly onPress: Msg;
    };
    /** Drawn in the flow at every width, as a workbench shows it, not floating. */
    readonly inline?: boolean;
  },
) => {
  const itemClass = (current: boolean) =>
    cx(
      "flex h-12 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-(--speed-control-fade) ease-control focus-visible:ring-1 focus-visible:ring-brand-focus",
      current
        ? "bg-control-pressed text-foreground"
        : "text-ink-muted hover:bg-control-hover hover:text-foreground",
    );

  const surface = "border border-hairline bg-popover text-popover-foreground shadow-overlay";

  return h.div
    .attr("data-slot", "bottom-bar")
    .class(
      options.inline === true
        ? "flex items-end gap-2"
        : "pointer-events-none fixed inset-x-3 bottom-(--bottom-bar-bottom) z-30 flex items-end gap-2 sm:hidden",
    )
    .children(
      h.nav
        .attrs({ "aria-label": options.label, "data-slot": "bottom-bar-nav" })
        .class(
          cx("pointer-events-auto flex h-14 min-w-0 flex-1 items-center rounded-full p-1", surface),
        )
        .children(
          ...options.items.map((item) => {
            const content = h.span
              .class("relative inline-grid place-items-center")
              .children(
                icon(h, item.icon, "size-5"),
                item.dot === true &&
                  h.span
                    .attrs({ "aria-hidden": "true", "data-slot": "bottom-bar-dot" })
                    .class("absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-brand"),
              );
            const isCurrent = item.current === true;

            if (item.href !== undefined) {
              const link = h.a
                .key(item.key)
                .attrs({
                  ...(isCurrent ? { "aria-current": "true" } : {}),
                  "aria-label": item.label,
                  "data-slot": "bottom-bar-item",
                  href: item.href,
                })
                .class(itemClass(isCurrent));

              return (
                item.onPress === undefined ? link : link.on("click", () => item.onPress)
              ).children(content);
            }

            return h.button
              .key(item.key)
              .attrs({
                "aria-label": item.label,
                "data-slot": "bottom-bar-item",
                type: "button",
                ...(item.expanded !== undefined
                  ? {
                      "aria-expanded": item.expanded ? "true" : "false",
                      "aria-haspopup": "dialog",
                    }
                  : {}),
              })
              .class(itemClass(item.expanded === true))
              .on("click", () => item.onPress)
              .children(content);
          }),
        ),
      options.compose !== undefined &&
        h.button
          .attrs({
            "aria-label": options.compose.label,
            "data-slot": "bottom-bar-compose",
            type: "button",
          })
          .class(
            cx(
              "pointer-events-auto inline-grid size-14 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-surface-2 focus-visible:ring-1 focus-visible:ring-brand-focus",
              surface,
            ),
          )
          .on("click", () => options.compose?.onPress)
          .children(icon(h, options.compose.icon, "size-5")),
    );
};
