import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";
import type { InputModality } from "../keyboard/modality";
import { uiStatusDot } from "../primitives/display";
import type { StatusTone } from "../primitives/display";

/**
 * Dense `36px` grouped list header (`--surface-2`, `rounded-lg`, `13px / 500`,
 * `tabular-nums` count).
 */
export const uiDataGroupHeader = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly count?: number | string;
    readonly tone?: StatusTone;
    readonly right?: View.Input<Msg, R>;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "data-group-header")
    .class(
      cx(
        "mx-1.5 mt-1 flex h-9 items-center justify-between gap-2 rounded-lg bg-surface-2/45 px-3 text-ui font-medium text-ink-muted first:mt-0",
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex min-w-0 items-center gap-2")
        .children(
          options.tone !== undefined && uiStatusDot(h, options.tone, { className: "size-2" }),
          h.span.class("truncate text-ink-muted").children(options.title),
          options.count !== undefined &&
            h.span
              .class("text-ui font-normal tabular-nums text-ink-tertiary")
              .children(String(options.count)),
        ),
      options.right !== undefined &&
        h.div.class("flex shrink-0 items-center gap-1.5").children(options.right),
    );

/**
 * Dense `44px` single-line workspace row (or `55px` `"inbox"` density) with
 * borderless `0px` box geometry, active keyboard cursor indicator
 * (`--surface-2` + `2px --brand` inset accent), multi-select state
 * (`--brand-tint`), mono identifier & timestamp (`tabular-nums`), and
 * right-aligned metadata slot.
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
    readonly selected?: boolean;
    readonly selectable?: boolean;
    readonly density?: "default" | "inbox";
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

  const row = h.div
    .key(options.rowKey)
    .attrs({
      "aria-selected": isSelected ? "true" : "false",
      "data-active": isActive ? "true" : "false",
      "data-selected": isSelected ? "true" : "false",
      "data-slot": "data-row",
      role: "option",
      tabindex: isActive ? "0" : "-1",
    })
    .class(
      cx(
        "group/row relative mx-1.5 flex items-center justify-between gap-2 rounded-lg border-0 px-3 text-ui outline-none select-none transition-[color] duration-150 ease-ui focus-visible:ring-1 focus-visible:ring-brand-focus",
        isInbox ? "h-13.75" : "h-11",
        isSelected
          ? "bg-brand-tint text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-brand"
          : isActive
            ? "bg-surface-2/90 text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-brand"
            : "text-foreground hover:bg-surface-2/55 group-data-[modality=keyboard]/list:hover:bg-transparent",
        options.className,
      ),
    );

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
          type: "button",
        })
        .class(
          cx(
            "inline-grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-sm outline-none transition-opacity focus-visible:ring-1 focus-visible:ring-brand-focus",
            isSelected
              ? "border border-brand bg-brand text-white opacity-100"
              : "hairline-strong bg-surface-1 text-transparent opacity-0 group-hover/row:border-ink-tertiary group-hover/row:opacity-100 group-data-[modality=keyboard]/list:group-hover/row:opacity-0 group-focus-within/row:opacity-100",
          ),
        )
        .on("click", () => options.onToggleSelect)
        .children(
          isSelected
            ? h.svg
                .class("size-2.5")
                .attrs({
                  "aria-hidden": "true",
                  fill: "none",
                  stroke: "currentColor",
                  "stroke-linecap": "round",
                  "stroke-linejoin": "round",
                  "stroke-width": "3",
                  viewBox: "0 0 24 24",
                })
                .children(h.path.attr("d", "M20 6 9 17l-5-5"))
            : false,
        ),
    h.div
      .class("flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-1")
      .on("click", () => options.onOpen ?? options.onActivate)
      .children(
        h.div
          .class("flex min-w-0 flex-1 items-center gap-2.5")
          .children(
            options.tone !== undefined && uiStatusDot(h, options.tone, { className: "size-2" }),
            options.identifier !== undefined &&
              h.span
                .class(
                  cx("shrink-0 text-ui-id", isSelected ? "text-ink-subtle" : "text-ink-tertiary"),
                )
                .children(options.identifier),
            options.leading !== undefined && options.leading,
            h.span.class("truncate text-ui font-medium text-foreground").children(options.title),
          ),
        h.div
          .class("flex shrink-0 items-center gap-2.5")
          .children(
            options.trailing !== undefined && options.trailing,
            options.timestamp !== undefined &&
              h.span
                .class(
                  cx(
                    "min-w-12 text-right text-ui-xs tabular-nums",
                    isSelected ? "text-ink-subtle" : "text-ink-tertiary",
                  ),
                )
                .children(options.timestamp),
          ),
      ),
  );
};

/** Container for dense grouped or flat keyboard-navigable workspace lists. */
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
    .class(cx("group/list flex flex-col gap-0.5 pb-2", options.className));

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
