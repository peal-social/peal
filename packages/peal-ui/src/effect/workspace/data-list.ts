import type { Renderer, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ChevronRight, Plus } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import type { InputModality } from "../keyboard/modality";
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
 * A `44px` row of a data list (or `55px` at `"inbox"` density), edge to edge
 * with the next (DESIGN.md, Data lists). Its state is drawn on its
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
 * `active` is the roving tab stop (`tabindex="0"`), and only its checkbox is
 * in the tab order; give `ref` (`Row.at(key)`) to move focus to it from the
 * keyboard. The ring is drawn on the active row only, so the row showing it
 * is always the one `x` and `o` act on.
 */
export const uiDataRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly rowKey: string;
    readonly title: string;
    readonly identifier?: string;
    readonly timestamp?: string;
    readonly tone?: StatusTone;
    readonly active?: boolean;
    /** Open in the inspector or the detail pane (`aria-current`). */
    readonly current?: boolean;
    /** Drawn as under the pointer, for the workbench. */
    readonly highlighted?: boolean;
    readonly selected?: boolean;
    readonly selectable?: boolean;
    readonly density?: "default" | "inbox";
    readonly ref?: Renderer.Ref<HTMLDivElement>;
    readonly onActivate?: Msg;
    readonly onOpen?: Msg;
    readonly onToggleSelect?: Msg;
    readonly onPointerHover?: Msg;
    readonly leading?: View.Input<Msg, R>;
    readonly trailing?: View.Input<Msg, R>;
    readonly className?: string;
  },
) => {
  const isActive = options.active === true;
  const isSelected = options.selected === true;
  const isInbox = options.density === "inbox";
  const onOpen = options.onOpen ?? options.onActivate;

  const base = h.div
    .key(options.rowKey)
    .attrs({
      ...(options.current === true ? { "aria-current": "true" } : {}),
      "aria-selected": isSelected ? "true" : "false",
      "data-active": isActive ? "true" : "false",
      ...(options.highlighted === true ? { "data-highlighted": "true" } : {}),
      "data-selected": isSelected ? "true" : "false",
      "data-slot": "data-row",
      role: "option",
      tabindex: isActive ? "0" : "-1",
    })
    .class(
      cx(
        "group/row list-row flex shrink-0 items-center gap-2 px-4 text-ui text-foreground select-none",
        isInbox ? "h-13.75" : "h-11",
        options.className,
      ),
    );

  const row = options.ref === undefined ? base : base.ref(options.ref);

  const interactiveRow =
    options.onPointerHover !== undefined
      ? row.on("pointerenter", () => options.onPointerHover)
      : row;

  return interactiveRow.children(
    options.selectable === true &&
      h.button
        .attrs({
          "aria-checked": isSelected ? "true" : "false",
          "aria-label": options.title,
          "data-checked": isSelected ? "" : undefined,
          "data-slot": "data-row-checkbox",
          role: "checkbox",
          // Only the active row's checkbox is a tab stop: the others are
          // reached through their row (`x`, or the pointer).
          tabindex: isActive ? "0" : "-1",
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
    h.div
      .class("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2")
      .on("click", () => onOpen)
      .children(
        options.tone !== undefined && stateSlot(h, options.tone),
        options.identifier !== undefined &&
          h.span
            .attr("data-slot", "data-row-id")
            .class(
              cx(
                "w-(--workspace-row-id-width) shrink-0 truncate text-ui-id",
                isSelected ? "text-ink-subtle" : "text-ink-tertiary",
              ),
            )
            .children(options.identifier),
        options.leading !== undefined && options.leading,
        h.span.class("min-w-0 truncate font-medium").children(options.title),
      ),
    options.trailing !== undefined &&
      h.div.class("flex shrink-0 items-center gap-1.5").children(options.trailing),
    options.timestamp !== undefined &&
      h.span
        .attr("data-slot", "data-row-date")
        .class(
          "flex h-full min-w-15 shrink-0 cursor-pointer items-center justify-end text-ui-xs font-normal whitespace-nowrap tabular-nums text-ink-muted",
        )
        .on("click", () => onOpen)
        .children(options.timestamp),
  );
};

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
      role: "listbox",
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
