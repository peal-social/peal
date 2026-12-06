import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";
import { uiStatusDot } from "../primitives/display";
import type { StatusTone } from "../primitives/display";

/**
 * Dense `36px` grouped list header (`--surface-2`, `rounded-lg`, `13px / 500`,
 * `tabular-nums` count).
 */
export const uiDataGroupHeader = <Msg, RightC extends View.Input<Msg, any> = undefined>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly count?: number | string;
    readonly tone?: StatusTone;
    readonly right?: RightC;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "data-group-header")
    .class(
      cx(
        "flex h-9 items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 text-xs font-medium text-ink-muted",
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex min-w-0 items-center gap-2")
        .children(
          options.tone !== undefined && uiStatusDot(h, options.tone),
          h.span.class("truncate").children(options.title),
          options.count !== undefined &&
            h.span
              .class("font-mono text-xs tabular-nums text-ink-tertiary")
              .children(String(options.count)),
        ),
      options.right !== undefined &&
        h.div.class("flex shrink-0 items-center gap-1.5").children(options.right),
    );

/**
 * Dense `40px` single-line workspace row with active keyboard cursor
 * (`--surface-3` + `2px --brand` left border), multi-select state
 * (`--brand-tint`), mono identifier & timestamp (`tabular-nums`), and
 * right-aligned metadata slot.
 */
export const uiDataRow = <
  Msg,
  LeadingC extends View.Input<Msg, any> = undefined,
  TrailingC extends View.Input<Msg, any> = undefined,
>(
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
    readonly onActivate?: Msg;
    readonly onOpen?: Msg;
    readonly onToggleSelect?: Msg;
    readonly onPointerHover?: Msg;
    readonly leading?: LeadingC;
    readonly trailing?: TrailingC;
    readonly className?: string;
  },
) => {
  const isActive = options.active === true;
  const isSelected = options.selected === true;

  return h.div
    .key(options.rowKey)
    .attrs({
      "aria-selected": isSelected ? "true" : isActive ? "true" : "false",
      "data-active": isActive ? "true" : "false",
      "data-selected": isSelected ? "true" : "false",
      "data-slot": "data-row",
      role: "option",
      tabindex: isActive ? "0" : "-1",
    })
    .class(
      cx(
        "group/row flex h-10 items-center justify-between gap-2 rounded-md border-l-2 px-3 text-sm outline-none select-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-ring/50",
        isSelected
          ? "border-l-brand bg-brand-tint text-foreground"
          : isActive
            ? "border-l-brand bg-surface-3 text-foreground"
            : "border-l-transparent text-foreground hover:bg-surface-2",
        options.className,
      ),
    )
    .on("pointerenter", () => options.onPointerHover)
    .children(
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
              "inline-grid size-4 shrink-0 cursor-pointer place-items-center rounded-sm border text-xs transition-colors",
              isSelected
                ? "border-brand bg-brand text-white"
                : "border-hairline-strong bg-surface-1 text-transparent group-hover/row:border-ink-tertiary",
            ),
          )
          .on("click", () => options.onToggleSelect)
          .children(isSelected ? "✓" : ""),
      h.div
        .class("flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-1")
        .on("click", () => options.onOpen ?? options.onActivate)
        .children(
          h.div
            .class("flex min-w-0 flex-1 items-center gap-2")
            .children(
              options.tone !== undefined && uiStatusDot(h, options.tone),
              options.identifier !== undefined &&
                h.span
                  .class("shrink-0 font-mono text-xs tabular-nums text-ink-tertiary")
                  .children(options.identifier),
              options.leading !== undefined && options.leading,
              h.span.class("truncate text-sm font-medium text-foreground").children(options.title),
            ),
          h.div
            .class("flex shrink-0 items-center gap-2")
            .children(
              options.trailing !== undefined && options.trailing,
              options.timestamp !== undefined &&
                h.span
                  .class("min-w-12 text-right font-mono text-xs tabular-nums text-ink-tertiary")
                  .children(options.timestamp),
            ),
        ),
    );
};

/** Container for dense grouped or flat keyboard-navigable workspace lists. */
export const uiDataList = <Msg, C extends View.Input<Msg, any> = undefined>(
  h: Html.H<Msg>,
  options: {
    readonly ariaLabel: string;
    readonly multiselectable?: boolean;
    readonly className?: string;
    readonly children?: C;
  },
) =>
  h.div
    .attrs({
      "aria-label": options.ariaLabel,
      ...(options.multiselectable === true ? { "aria-multiselectable": "true" } : {}),
      "data-slot": "data-list",
      role: "listbox",
    })
    .class(cx("flex flex-col gap-0.5 p-2", options.className))
    .children(options.children);
