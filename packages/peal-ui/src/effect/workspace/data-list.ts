import type { Renderer, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ChevronRight, Plus } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import type { InputModality } from "../keyboard/modality";
import type { ContextMenuTrigger } from "../overlays";
import { checkboxCheck } from "../primitives";
import { uiStatusDot } from "../primitives/display";
import type { StatusTone } from "../primitives/display";

// The 14px box a state icon (a status dot) sits centred in, in a row and in a
// group header (`dataListPx.stateIcon`).
const stateSlot = <Msg>(h: Html.H<Msg>, tone: StatusTone) =>
  h.span
    .attr("data-slot", "data-state-icon")
    .class("inline-grid size-3.5 shrink-0 place-items-center")
    .children(uiStatusDot(h, tone, { className: "size-2" }));

/** What a data list's group header shows (`uiDataGroupHeader`). */
export interface DataGroupHeaderOptions<Msg> {
  readonly title: string;
  readonly count?: number | string;
  readonly tone?: StatusTone;
  /** Collapsed: the chevron points to the name, and the page hides the group's rows. */
  readonly collapsed?: boolean;
  readonly onToggle?: Msg;
  readonly onCreate?: Msg;
  /** The "+" button's name, as it has no text: "New post in Scheduled". */
  readonly createLabel?: string;
  /** The name's `id`, so a group (`uiDataGroup`) can take it as its label. */
  readonly nameId?: string;
  readonly className?: string;
}

/**
 * A `36px` group header of a data list (DESIGN.md, Data lists): inset `8px`
 * from the panel's edges like the rows' highlight, `rounded-highlight`, a
 * `--surface-2` fill, padding `0 8px`, its parts `8px` apart: a collapse
 * chevron (a `20px` button, `16px` icon) when `onToggle` is given, the `14px`
 * state icon, the name (`small` 500) and the count (`small` 450,
 * `--ink-muted`, `tabular-nums`), and at the end a `24px` "+" button when
 * `onCreate` is given (create in this group). In a listbox it goes inside its
 * `uiDataGroup`, never between options.
 */
export const uiDataGroupHeader = <Msg>(h: Html.H<Msg>, options: DataGroupHeaderOptions<Msg>) => {
  const collapsed = options.collapsed === true;

  return h.div
    .attrs({
      "data-collapsed": collapsed ? "true" : "false",
      "data-slot": "data-group-header",
    })
    .class(
      cx(
        "mx-(--workspace-row-inset) flex h-9 shrink-0 items-center gap-2 rounded-highlight bg-surface-2 px-2 text-ui",
        options.className,
      ),
    )
    .children(
      options.onToggle !== undefined &&
        h.button
          .attrs({
            "aria-expanded": collapsed ? "false" : "true",
            "aria-label": options.title,
            "data-slot": "data-group-toggle",
            type: "button",
          })
          .class(
            "inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-ink-tertiary outline-none transition-colors duration-(--speed-control-fade) ease-control hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
          )
          .on("click", () => options.onToggle)
          .children(
            icon(
              h,
              ChevronRight,
              cx(
                "size-4 shrink-0 transition-transform duration-(--speed-quick) motion-reduce:transition-none",
                !collapsed && "rotate-90",
              ),
            ),
          ),
      options.tone !== undefined && stateSlot(h, options.tone),
      h.span
        .attrs(options.nameId === undefined ? {} : { id: options.nameId })
        .class("min-w-0 truncate font-medium text-foreground")
        .children(options.title),
      options.count !== undefined &&
        h.span
          .class("shrink-0 font-normal tabular-nums text-ink-muted")
          .children(String(options.count)),
      // A plain button, not `uiButton`: an icon button's coarse 44px
      // minimum would outgrow the 36px header, so it takes the hit area
      // around it instead (globals.css, coarse pointers).
      options.onCreate !== undefined &&
        h.button
          .attrs({
            "aria-label": options.createLabel ?? options.title,
            "data-slot": "data-group-create",
            type: "button",
          })
          .class(
            "ml-auto inline-grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-ink-tertiary outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-surface-3 hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
          )
          .on("click", () => options.onCreate)
          .children(icon(h, Plus, "size-3.5")),
    );
};

/**
 * A group of a data list (DESIGN.md, Data lists): `role="group"`, named by
 * its header's name, holding the header and then its rows, so the listbox
 * owns only groups and options and the header's buttons sit outside every
 * option. `id` must be unique in the page; the header's name takes
 * `${id}-name`. Groups sit `4px` apart (`--workspace-group-gap`).
 */
export const uiDataGroup = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly header: DataGroupHeaderOptions<Msg>;
    readonly children?: readonly View.Input<Msg, R>[];
  },
) => {
  const nameId = `${options.id}-name`;

  return h.div
    .key(options.id)
    .attrs({ "aria-labelledby": nameId, "data-slot": "data-group", role: "group" })
    .class("flex flex-col")
    .children(uiDataGroupHeader(h, { ...options.header, nameId }), ...(options.children ?? []));
};

/**
 * A `44px` row of a data list (or the `50px` two-line entity row), edge to
 * edge with the next (DESIGN.md, Data lists). Its state is drawn on its
 * `::before` (`list-row` in globals.css), inset `8px` on each side, so it
 * never shifts the layout: a neutral fill under the pointer, while
 * `highlighted` (the workbench's hover) or `current` (open in the
 * inspector); the keyboard cursor (`active` in a keyboard-driven list, or
 * keyboard focus on the active row) adds a `1px` ring in the focus colour;
 * `selected` takes the brand tint and a lighter brand ring.
 *
 * Its columns, `8px` apart from `16px` in: the checkbox when `selectable`
 * (shown under the pointer, with focus in the row, on a selected row, or
 * while any row of the list is selected), the `14px` state icon, the
 * identifier in a fixed column, `leading`, the title (`small` 500,
 * truncating), then at the end `trailing` (tag pills, an avatar, row
 * actions) and the date on one line, right-aligned in a column as wide as
 * it is and at least `60px` (`mini` 450, `--ink-muted`).
 *
 * `tabStop` (by default `active`) is the roving tab stop (`tabindex="0"`),
 * and only its checkbox is in the tab order; give `ref` (`Row.at(key)`) to
 * move focus to it from the keyboard. The ring is drawn on the active row
 * only, so the row showing it is always the one `x` and `o` act on.
 */
export const uiDataRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly rowKey: string;
    readonly title: string;
    readonly identifier?: string;
    readonly timestamp?: string;
    /** Shorter date shown below `sm` (`< 640px`) so the title keeps horizontal room on mobile. */
    readonly compactTimestamp?: string;
    readonly tone?: StatusTone;
    readonly active?: boolean;
    /** Open in the inspector or the detail pane (`aria-current`). */
    readonly current?: boolean;
    /** Drawn as under the pointer, for the workbench. */
    readonly highlighted?: boolean;
    readonly selected?: boolean;
    readonly selectable?: boolean;
    /** `"entity"`: the 50px two-line row of an entity list (Channels, the inbox). */
    readonly density?: "default" | "entity";
    /**
     * The row is a link to what it opens (the inbox's threads): its own tab
     * stop, or with `tabStop` the list's one roving tab stop when it is the
     * tab stop row (`tabindex="-1"` otherwise), drawing the cursor's ring
     * while it has keyboard focus (never from the keyboard's modality
     * alone). With `current`, it is `aria-current="true"`. Its leading slot
     * starts `24px` in, after the dot column. `ref` and `trigger` are for
     * rows that are not links.
     */
    readonly href?: string;
    /**
     * A `6px` `--brand` dot centred in the row's `16px` dot column, after
     * the highlight's `8px` inset (an unread or waiting item), its `label`
     * said to assistive tech only.
     */
    readonly marker?: { readonly label?: string };
    /** The sub-line holds figures ("2 of 3 waiting"): weight `450`, `tabular-nums`. */
    readonly subtitleNumeric?: boolean;
    /**
     * A count pill before the date (`18px`, `micro` 500, the brand tint),
     * drawn only above `0` and hidden from assistive tech: the sub-line says it.
     */
    readonly count?: number;
    /** The date's ISO form, so the date is a `time` element. */
    readonly timestampDateTime?: string;
    /**
     * An entity row's date column: `"fixed"` (the default) is `11ch` wide and
     * hides in a narrow panel; `"fit"` sizes to its content with tighter
     * horizontal gaps and always shows (an entity list in the `244px`
     * contextual sidebar).
     */
    readonly dateColumn?: "fit" | "fixed";
    /**
     * `"list"`: a row of a `uiDataList` with `semantics: "list"`, for rows
     * that hold links and buttons. It has no role and no tab stop of its
     * own: the element around it is the list item (`uiContextMenu`'s
     * `triggerAttributes`).
     */
    readonly semantics?: "list" | "listbox";
    /**
     * Makes the row itself the area its context menu opens on
     * (`uiContextMenu`'s `row`), so no element sits between the list and
     * its option.
     */
    readonly trigger?: ContextMenuTrigger;
    /**
     * Said before the date for assistive tech only ("Added"), when a column
     * header names the date column for sighted readers.
     */
    readonly timestampLabel?: string;
    /** The line under the title (entity rows): `mini` 500, `--ink-muted`. */
    readonly subtitle?: string;
    /** The status column (entity rows): a 6px dot and its label. */
    readonly status?: { readonly tone: StatusTone; readonly label: string };
    /** The row menu, last in the row: shown under the pointer or with focus in the row. */
    readonly menu?: View.Input<Msg, R>;
    readonly ref?: Renderer.Ref<HTMLDivElement>;
    readonly onActivate?: Msg;
    readonly onOpen?: Msg;
    /**
     * A link row was followed with a plain click (no modifier, the main
     * button): the link still goes where it leads, so a caller can close
     * the drawer it sits in.
     */
    readonly onFollow?: Msg;
    readonly onToggleSelect?: Msg;
    readonly onPointerHover?: Msg;
    /** Focus came into the row (Tab, a click): the list makes it the active row. */
    readonly onFocusIn?: Msg;
    /** Focus left the row, for somewhere outside it. */
    readonly onFocusOut?: Msg;
    /**
     * The list's one tab stop: the active row, or the first one while none
     * is. It defaults to `active`.
     */
    readonly tabStop?: boolean;
    readonly leading?: View.Input<Msg, R>;
    readonly trailing?: View.Input<Msg, R>;
    readonly className?: string;
  },
) => {
  // The row's keyboard model: `isTabStop` makes it the list's one tab stop
  // (its checkbox with it), `onFocusIn` / `onFocusOut` tell the list where
  // focus is, and `trigger` makes it its context menu's target, below.
  const isActive = options.active === true;
  const isTabStop = options.tabStop ?? isActive;
  const isSelected = options.selected === true;
  const isEntity = options.density === "entity";
  const isLink = options.href !== undefined;
  const isListItem = options.semantics === "list" || isLink;
  const onOpen = isLink ? undefined : (options.onOpen ?? options.onActivate);
  const fixedDate = isEntity && options.dateColumn !== "fit";
  const fitDate = isEntity && options.dateColumn === "fit";
  const count = options.count ?? 0;

  const rowAttrs = {
    ...(options.current === true ? { "aria-current": "true" as const } : {}),
    ...(isListItem ? {} : { "aria-selected": isSelected ? ("true" as const) : ("false" as const) }),
    // A link row is its own tab stop, so keyboard focus on it is the
    // cursor: it is always active.
    "data-active": isActive || isLink ? "true" : "false",
    ...(options.highlighted === true ? { "data-highlighted": "true" } : {}),
    "data-selected": isSelected ? "true" : "false",
    "data-slot": "data-row",
    ...(isListItem ? {} : { role: "option" as const }),
    ...(isListItem ? {} : { tabindex: isTabStop ? "0" : "-1" }),
    // A link row in a list with one roving tab stop (`tabStop` given): its
    // link is that stop, the others' links are reached through the list.
    // Without `tabStop` each link row is its own tab stop (the inbox).
    ...(isLink && options.tabStop !== undefined ? { tabindex: isTabStop ? "0" : "-1" } : {}),
  };
  const rowClass = cx(
    "group/row list-row flex shrink-0 items-center text-ui text-foreground select-none",
    fitDate ? "gap-1.5" : "gap-2",
    // A row that opens an item keeps a 16px dot column after the
    // highlight's inset, so its leading slot starts 24px in.
    isEntity ? (isLink ? "h-12.5 pr-3 pl-6" : "h-12.5 pr-3 pl-4") : "h-11 px-4",
    options.className,
  );

  const content = [
    options.marker !== undefined &&
      h.span
        .attrs({ "aria-hidden": "true", "data-slot": "data-row-marker" })
        .class("absolute top-1/2 left-4 size-1.5 -translate-1/2 rounded-full bg-brand"),
    options.marker?.label !== undefined &&
      h.span.class("sr-only").children(`${options.marker.label} `),
    options.selectable === true &&
      h.button
        .attrs({
          "aria-checked": isSelected ? "true" : "false",
          "aria-label": options.title,
          "data-checked": isSelected ? "" : undefined,
          "data-slot": "data-row-checkbox",
          role: "checkbox",
          // Only the tab stop row's checkbox is a tab stop: the others are
          // reached through their row (`x`, or the pointer).
          tabindex: isTabStop ? "0" : "-1",
          type: "button",
        })
        // DESIGN.md, Switches and checkboxes: the checkbox changes state at
        // once; unchecked, it shows only while the pointer is on the row,
        // focus is in it or any row of the list is selected (`list-row` in
        // globals.css).
        .class(
          cx(
            "inline-grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-keycap border outline-none transition-opacity focus-visible:ring-1 focus-visible:ring-brand-focus",
            isSelected ? "border-brand bg-brand text-white" : "border-ink-tertiary bg-transparent",
          ),
        )
        .on("click", () => options.onToggleSelect)
        .children(isSelected && checkboxCheck(h)),
    (onOpen === undefined
      ? h.div.class(cx("flex h-full min-w-0 flex-1 items-center", fitDate ? "gap-1.5" : "gap-2"))
      : h.div
          .class(
            cx(
              "flex h-full min-w-0 flex-1 cursor-pointer items-center",
              fitDate ? "gap-1.5" : "gap-2",
            ),
          )
          .on("click", () => onOpen)
    ).children(
      options.tone !== undefined && stateSlot(h, options.tone),
      options.identifier !== undefined &&
        h.span
          .attr("data-slot", "data-row-id")
          .class(
            cx(
              "hidden w-(--workspace-row-id-width) shrink-0 truncate text-ui-id sm:inline",
              isSelected ? "text-ink-subtle" : "text-ink-tertiary",
            ),
          )
          .children(options.identifier),
      options.leading !== undefined &&
        (isEntity
          ? h.span
              .attr("data-slot", "data-row-leading")
              .class(cx("inline-grid shrink-0 place-items-center", fitDate ? "size-5" : "size-6"))
              .children(options.leading)
          : options.leading),
      options.subtitle === undefined
        ? h.span
            .attrs({ "data-slot": "data-row-title", dir: "auto" })
            .class("min-w-0 truncate font-medium")
            .children(options.title)
        : h.span.class("flex min-w-0 flex-col").children(
            h.span
              .attrs({ "data-slot": "data-row-title", dir: "auto" })
              .class("truncate font-medium")
              .children(options.title),
            h.span
              .attr("data-slot", "data-row-subtitle")
              .class(
                cx(
                  "truncate text-ui-xs text-ink-muted",
                  options.subtitleNumeric === true ? "font-normal tabular-nums" : "font-medium",
                ),
              )
              .children(options.subtitle),
          ),
    ),
    options.trailing !== undefined &&
      h.div.class("flex shrink-0 items-center gap-1.5").children(options.trailing),
    options.status !== undefined &&
      h.span
        .attr("data-slot", "data-row-status")
        .class(
          "flex w-(--workspace-row-status-width) shrink-0 items-center gap-1.5 text-ui-xs font-normal text-ink-muted",
        )
        .children(
          uiStatusDot(h, options.status.tone, { className: "size-1.5" }),
          h.span.class("truncate").children(options.status.label),
        ),
    count > 0 &&
      h.span
        .attrs({ "aria-hidden": "true", "data-slot": "data-row-count" })
        .class(
          "inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-brand-tint px-1.5 text-micro font-medium tabular-nums text-brand-text",
        )
        .children(String(count)),
    options.timestamp !== undefined &&
      options.compactTimestamp !== undefined &&
      (() => {
        const compactDate = (
          options.timestampDateTime === undefined
            ? h.span
            : h.time.attr("datetime", options.timestampDateTime)
        )
          .attr("data-slot", "data-row-date-compact")
          .class(
            cx(
              "flex h-full shrink-0 items-center justify-end text-ui-xs font-normal whitespace-nowrap tabular-nums text-ink-muted sm:hidden",
              onOpen !== undefined && "cursor-pointer",
            ),
          );

        return (
          onOpen === undefined ? compactDate : compactDate.on("click", () => onOpen)
        ).children(
          options.timestampLabel !== undefined &&
            h.span.class("sr-only").children(`${options.timestampLabel} `),
          options.compactTimestamp,
        );
      })(),
    options.timestamp !== undefined &&
      (() => {
        const baseDate = (
          options.timestampDateTime === undefined
            ? h.span
            : h.time.attr("datetime", options.timestampDateTime)
        )
          .attr("data-slot", "data-row-date")
          .class(
            cx(
              "h-full shrink-0 items-center justify-end text-ui-xs font-normal whitespace-nowrap tabular-nums text-ink-muted",
              // An entity row's dates sit in a fixed column, so the status
              // column before it lines up from row to row; it hides in a
              // narrow panel (`columns-wide`, DESIGN.md, Data lists). In the
              // `244px` contextual sidebar (`dateColumn: "fit"`), the date
              // sizes to its content with no 60px floor so title and subtitle
              // keep room.
              fixedDate
                ? "hidden w-(--workspace-row-date-width) columns-wide:flex"
                : fitDate
                  ? "flex"
                  : options.compactTimestamp !== undefined
                    ? "hidden sm:flex sm:min-w-15"
                    : "flex min-w-15",
              onOpen !== undefined && "cursor-pointer",
            ),
          );

        return (onOpen === undefined ? baseDate : baseDate.on("click", () => onOpen)).children(
          options.timestampLabel !== undefined &&
            h.span.class("sr-only").children(`${options.timestampLabel} `),
          options.timestamp,
        );
      })(),
    options.menu !== undefined &&
      h.span
        .attr("data-slot", "data-row-menu")
        .class("inline-flex shrink-0")
        .children(options.menu),
  ];

  if (isLink) {
    const plainLink = h.a
      .key(options.rowKey)
      .attrs({ ...rowAttrs, href: options.href ?? "" })
      .class(rowClass);
    const onFollow = options.onFollow;
    const link =
      onFollow === undefined
        ? plainLink
        : plainLink.on("click", ({ alt, button, ctrl, meta, shift }) =>
            button !== 0 || alt || ctrl || meta || shift ? undefined : onFollow,
          );
    const hoverLink =
      options.onPointerHover === undefined
        ? link
        : link.on("pointerenter", () => options.onPointerHover);
    const focusInLink =
      options.onFocusIn === undefined
        ? hoverLink
        : hoverLink.on("focusin", () => options.onFocusIn);

    return (
      options.onFocusOut === undefined
        ? focusInLink
        : focusInLink.on("focusout", ({ within }) => (within ? undefined : options.onFocusOut))
    ).children(...content);
  }

  const base = h.div.key(options.rowKey).attrs(rowAttrs).class(rowClass);
  const row = options.ref === undefined ? base : base.ref(options.ref);

  const hoverRow =
    options.onPointerHover !== undefined
      ? row.on("pointerenter", () => options.onPointerHover)
      : row;
  const focusInRow =
    options.onFocusIn !== undefined ? hoverRow.on("focusin", () => options.onFocusIn) : hoverRow;
  const interactiveRow =
    options.onFocusOut !== undefined
      ? focusInRow.on("focusout", ({ within }) => (within ? undefined : options.onFocusOut))
      : focusInRow;

  return (
    options.trigger === undefined ? interactiveRow : options.trigger(interactiveRow)
  ).children(...content);
};

/**
 * The column header of an entity list (DESIGN.md, Data lists): `30px` tall,
 * padded like its rows, `mini` 450 labels in `--ink-muted` at each column's
 * start (the date's at its end, over right-aligned dates), with room kept
 * for the row menu. It names the columns for sighted readers only
 * (`aria-hidden`), and hides at `640px` and narrower: it and the list sit in
 * a `dataColumnsClass` container.
 */
export const uiDataColumnHeader = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly status?: string;
    readonly date?: string;
    /** The rows end in a row menu: keep its `32px`. */
    readonly menu?: boolean;
    readonly className?: string;
  },
) =>
  h.div
    .attrs({ "aria-hidden": "true", "data-slot": "data-column-header" })
    .class(
      cx(
        "hidden h-7.5 shrink-0 items-center gap-2 pr-3 pl-4 text-ui-xs font-normal text-ink-muted select-none columns-wide:flex",
        options.className,
      ),
    )
    .children(
      h.span.class("min-w-0 flex-1 truncate").children(options.title),
      options.status !== undefined &&
        h.span.class("w-(--workspace-row-status-width) shrink-0 truncate").children(options.status),
      options.date !== undefined &&
        h.span
          .class("w-(--workspace-row-date-width) shrink-0 truncate text-right")
          .children(options.date),
      // Room for the row menu, as wide as it on coarse pointers too
      // (globals.css).
      options.menu === true &&
        h.span.attr("data-slot", "data-column-menu").class("size-8 shrink-0"),
    );

/**
 * The size container an entity list and its column header sit in
 * (`data-columns`): at `640px` and narrower the header and the date column
 * hide (`columns-wide`, DESIGN.md, Data lists).
 */
export const dataColumnsClass = "@container/data-columns";

/**
 * A dense, grouped or flat, keyboard-navigable workspace list. Its rows sit
 * edge to edge, so one starts every `44px`. While `modality` is `"keyboard"`
 * (`data-modality`), the pointer's hover draws nothing and the active row
 * shows the cursor.
 */
export const uiDataList = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly ariaLabel: string;
    /** `"list"`: rows that hold links and buttons (`uiDataRow`'s `semantics`). */
    readonly semantics?: "list" | "listbox";
    readonly multiselectable?: boolean;
    readonly modality?: InputModality;
    readonly onPointerMove?: (x: number, y: number) => Msg;
    readonly onPointerDown?: Msg;
    readonly className?: string;
    readonly children?: View.Input<Msg, R>;
  },
) => {
  const base = h.div
    .attrs({
      "aria-label": options.ariaLabel,
      ...(options.multiselectable === true ? { "aria-multiselectable": "true" } : {}),
      ...(options.modality !== undefined ? { "data-modality": options.modality } : {}),
      "data-slot": "data-list",
      role: options.semantics === "list" ? "list" : "listbox",
    })
    .class(cx("group/list flex flex-col py-1.5", options.className));

  const withMove =
    options.modality === "keyboard" && options.onPointerMove !== undefined
      ? base.on("pointermove", (event) => options.onPointerMove?.(event.x, event.y))
      : base;

  const withDown =
    options.modality === "keyboard" && options.onPointerDown !== undefined
      ? withMove.on("pointerdown", () => options.onPointerDown)
      : withMove;

  return withDown.children(options.children);
};
