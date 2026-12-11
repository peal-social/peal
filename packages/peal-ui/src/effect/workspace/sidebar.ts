import type { Renderer, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ChevronLeft } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiKbdSequence, uiSearchField } from "../primitives";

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
    /**
     * A plain press on the link (no modifier key, the main button) sends
     * this instead of following it, such as the settings dialog's rows,
     * which change its page in place; a press with a modifier key still
     * opens the link where the browser would. `onPress` sends its message
     * alongside the link, which the Router still follows (the drawer
     * closing as it goes); a row takes one or the other, and `onFollow`
     * wins when both are given.
     */
    readonly onFollow?: Msg;
    readonly icon?: IconNode;
    readonly active?: boolean;
    /**
     * Draws the row as the pointer leaves it (`data-highlighted`): the hover
     * fill and text without a pointer, for a workbench or a row a caller
     * highlights itself.
     */
    readonly highlighted?: boolean;
    readonly badge?: number | string;
    readonly shortcut?: readonly string[];
    readonly variant?: "default" | "settings";
    /** The link element (`href !== undefined`), so a caller can move focus to it. */
    readonly linkRef?: Renderer.Ref<HTMLAnchorElement>;
    /** The button element (`href === undefined`), so a caller can move focus to it. */
    readonly buttonRef?: Renderer.Ref<HTMLButtonElement>;
    readonly className?: string;
  },
) => {
  const isActive = options.active === true;
  const isHighlighted = options.highlighted === true;
  const isSettings = options.variant === "settings";

  const rowClass = cx(
    "group/nav sidebar-row-fade flex h-7 w-full items-center justify-between gap-1.5 rounded-lg pr-2.25 text-left text-ui outline-none select-none focus-visible:ring-1 focus-visible:ring-brand-focus",
    isSettings ? "pl-2.75 font-normal" : "pl-1.5 font-medium",
    isActive
      ? "bg-surface-3/90 text-foreground"
      : "text-ink-muted hover:bg-surface-2/70 hover:text-foreground data-[highlighted=true]:bg-surface-2/70 data-[highlighted=true]:text-foreground",
    options.className,
  );

  const inner: View.Children<Msg, never> = [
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
          .attr("data-slot", "sidebar-item-badge")
          .class("shrink-0 font-mono text-xs tabular-nums text-ink-tertiary")
          .children(String(options.badge))
      : options.shortcut !== undefined && options.shortcut.length > 0
        ? h.span
            .class("hidden shrink-0 sidebar:group-hover/nav:inline-flex")
            .children(uiKbdSequence(h, options.shortcut))
        : false,
  ];

  if (options.href !== undefined) {
    const baseLink = h.a
      .attrs({
        ...(isActive ? { "aria-current": "page" } : {}),
        "data-active": isActive ? "true" : "false",
        ...(isHighlighted ? { "data-highlighted": "true" } : {}),
        "data-slot": "sidebar-item",
        href: options.href,
      })
      .class(rowClass);
    const link = options.linkRef === undefined ? baseLink : baseLink.ref(options.linkRef);

    if (options.onFollow !== undefined) {
      const follow = options.onFollow;

      return link
        .on(
          "click",
          ({ alt, button, ctrl, meta, shift }) =>
            button === 0 && !alt && !ctrl && !meta && !shift ? follow : undefined,
          { preventDefault: true },
        )
        .children(inner);
    }

    if (options.onPress !== undefined) {
      const press = options.onPress;

      return link
        .on("click", ({ alt, button, ctrl, meta, shift }) =>
          button !== 0 || alt || ctrl || meta || shift ? undefined : press,
        )
        .children(inner);
    }

    return link.children(inner);
  }

  // A button row that is the one in use (the More sheet's current
  // workspace) says so: it is no page, so `aria-current="true"`.
  const baseButton = h.button
    .attrs({
      ...(isActive ? { "aria-current": "true" } : {}),
      "data-active": isActive ? "true" : "false",
      ...(isHighlighted ? { "data-highlighted": "true" } : {}),
      "data-slot": "sidebar-item",
      type: "button",
    })
    .class(cx("cursor-pointer", rowClass))
    .on("click", () => options.onPress);

  return (
    options.buttonRef === undefined ? baseButton : baseButton.ref(options.buttonRef)
  ).children(inner);
};

/**
 * A sidebar section: a `28px` heading padded `0 4px`, `mini` at weight `500`
 * in `--ink-muted`, `8px` below what comes before it, then its rows `1px`
 * apart. `collapsed` hides the heading (a group without one) and keeps the rows.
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
 * the query, and a polite live region says a fixed line, without it, once. Takes pre-localized, permission-filtered groups, so no English
 * string lives here.
 */
export const uiSettingsSidebar = <Msg>(
  h: Html.H<Msg>,
  options: {
    /** "Back to app", above the search; the settings dialog has none. */
    readonly back?: { readonly href: string; readonly label: string };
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
    /** Drawn in the groups' place while the member's permissions load. */
    readonly pending?: View.Input<Msg>;
    /** Sent with every link, such as the drawer's close. */
    readonly onNavigate?: Msg;
    /**
     * A plain press on a page's row sends this with its address instead of
     * following the link (the settings dialog changes its page in place).
     */
    readonly onFollow?: (href: string) => Msg;
  },
) => {
  const query = options.query;
  const groups = filterSettingsSidebarGroups(options.groups, query);
  const noMatch = options.pending === undefined && groups.length === 0;

  const back = (backTo: { readonly href: string; readonly label: string }) => {
    const link = h.a
      .attrs({ "data-slot": "settings-back", href: backTo.href })
      .class(
        "inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 self-start rounded-full pr-3 pl-1.5 text-ui font-medium text-ink-muted outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
      );

    return (
      options.onNavigate === undefined ? link : link.on("click", () => options.onNavigate)
    ).children(
      icon(h, ChevronLeft, "size-3.5 shrink-0"),
      h.span.class("truncate").children(backTo.label),
    );
  };
  const onPress = options.onNavigate === undefined ? {} : { onPress: options.onNavigate };
  const onFollow = options.onFollow;

  return h.div
    .attr("data-slot", "settings-sidebar")
    .class("flex min-h-0 flex-1 flex-col")
    .children(
      options.back !== undefined &&
        h.div.class("flex flex-col pt-2 pl-1").children(back(options.back)),
      uiSearchField(h, {
        ariaLabel: options.searchLabel,
        className: cx(options.back !== undefined && "mt-3", "w-full shrink-0"),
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
                      href: item.href,
                      icon: item.icon,
                      label: item.label,
                      variant: "settings",
                      ...onPress,
                      ...(onFollow === undefined ? {} : { onFollow: onFollow(item.href) }),
                    }),
                  ),
                  collapsed: group.title === null,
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
