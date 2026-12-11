import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { ArrowDown, ArrowUp, Check } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiSelect } from "../overlays";
import { uiButton } from "../primitives";

/** Standard Display popover width & padding (`288px`). */
export const displayPopoverClass = "w-72 p-3";

/** Standard Filter popover width & padding (`288px`). */
export const filterPopoverClass = "w-72 p-3";

const PopoverSelectMessage = UiSchema.TaggedEnum({
  Closed: {},
  Opened: {},
  Picked: { value: Schema.String },
});

export const PopoverSelectEvents = UiSchema.TaggedEnum({
  Picked: { value: Schema.String },
});

export const PopoverSelectItemSchema = Schema.Struct({
  disabled: Schema.optional(Schema.Boolean),
  label: Schema.String,
  value: Schema.String,
});

export const PopoverSelectProps = Schema.Struct({
  ariaLabel: Schema.String,
  className: Schema.optional(Schema.String),
  items: Schema.Array(PopoverSelectItemSchema),
  value: Schema.String,
});

/**
 * Compact non-modal `uiSelect` designed for use inside a `Popover` (Display
 * popover rows). Owns its own `open` state (`restore: false`) so closing the
 * parent popover automatically resets it, and passes `modal: false` +
 * `alignItemWithTrigger: false` so Escape closes only the select without
 * dismissing the parent popover or hiding sibling controls.
 */
export const PopoverSelect = Html.component({
  events: PopoverSelectEvents,
  message: PopoverSelectMessage,
  model: Schema.Boolean,
  name: "PealPopoverSelect",
  props: PopoverSelectProps,
  restore: false,
}).make({
  init: () => false,
  update: {
    Closed: ($) => $.set(false),
    Opened: ($) => $.set(true),
    Picked: ($, { value }) => $.set(false).emit(PopoverSelectEvents.Picked({ value })),
  },
  view: (h, open) =>
    uiSelect(h, {
      align: "end",
      alignItemWithTrigger: false,
      ariaLabel: h.props.ariaLabel,
      ...(h.props.className === undefined ? {} : { className: h.props.className }),
      items: h.props.items.map(({ disabled, label, value }) => ({
        ...(disabled !== undefined ? { disabled } : {}),
        label,
        value,
      })),
      key: "select",
      maxWidth: "compact",
      modal: false,
      onChange: (value) => PopoverSelectMessage.Picked({ value }),
      onClose: () => PopoverSelectMessage.Closed(),
      onOpen: () => PopoverSelectMessage.Opened(),
      open,
      size: "sm",
      surface: "outline",
      text: "mini",
      value: h.props.value,
      width: "fit",
    }),
});

/**
 * Display popover container: stacks sections vertically with clean `1px`
 * hairline dividers between each section.
 */
export const uiDisplayPopover = <
  Msg,
  const Sections extends readonly (View.Input<Msg, any> | false | null | undefined)[],
>(
  h: Html.H<Msg>,
  sections: Sections,
) => {
  const present = sections.filter(
    (section): section is Exclude<Sections[number], false | null | undefined> =>
      section !== false && section !== null && section !== undefined,
  );

  return h.div
    .attr("data-slot", "display-popover")
    .class("flex flex-col gap-2.5")
    .children(
      ...present.map((section, index) =>
        h.div.class(cx("flex flex-col gap-2", index > 0 && "hairline-t pt-2.5")).children(section),
      ),
    );
};

/**
 * Compact 2-column row inside a Display popover: `label` on the start in
 * `--ink-muted` and `control` aligned to the end.
 */
export const uiDisplayRow = <Msg, const Control extends View.Input<Msg, any>>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly control: Control;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "display-row")
    .class(cx("flex items-center justify-between gap-2", options.className))
    .children(
      h.span.class("shrink-0 text-ui-xs font-medium text-ink-muted").children(options.label),
      h.div.class("flex min-w-0 items-center justify-end gap-1").children(options.control),
    );

/**
 * Compact `28×28` ascending/descending sort direction icon toggle button
 * paired beside an ordering picker on the same Display popover row.
 */
export const uiDirectionToggle = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly direction: "asc" | "desc";
    readonly ariaLabel: string;
    readonly onToggle: Msg;
    readonly className?: string;
  },
) =>
  uiButton(h, {
    ariaLabel: options.ariaLabel,
    className: cx("shrink-0", options.className),
    onPress: options.onToggle,
    size: "icon-xs",
    title: options.ariaLabel,
    variant: "outline",
  })
    .attrs({
      "data-direction": options.direction,
      "data-sort-direction-toggle": "",
    })
    .children(icon(h, options.direction === "asc" ? ArrowUp : ArrowDown, "size-3.5"));

/**
 * Structured vertical Filter popover container: pinned optional search field
 * at the top, a single scrollable body (`max-h-[min(58dvh,24rem)]`) holding
 * filter groups separated by `1px` hairlines (or an optional zero-match empty
 * message), and a pinned optional footer at the bottom.
 */
export const uiFilterPopover = <
  Msg,
  const Sections extends readonly (View.Input<Msg, any> | false | null | undefined)[],
  const Search extends View.Input<Msg, any> = never,
  const Footer extends View.Input<Msg, any> | false | null | undefined = never,
  const Empty extends View.Input<Msg, any> | false | null | undefined = never,
>(
  h: Html.H<Msg>,
  options: {
    readonly search?: Search;
    readonly sections: Sections;
    readonly empty?: Empty;
    readonly footer?: Footer;
  },
) => {
  const present = options.sections.filter(
    (section): section is Exclude<Sections[number], false | null | undefined> =>
      section !== false && section !== null && section !== undefined,
  );
  const hasEmpty = options.empty !== false && options.empty !== null && options.empty !== undefined;

  return h.div
    .attr("data-slot", "filter-popover")
    .class("flex flex-col gap-2.5")
    .children(
      options.search,
      (present.length > 0 || hasEmpty) &&
        h.div
          .attr("data-slot", "filter-popover-body")
          .class("flex max-h-(--filter-popover-body-max-height) flex-col gap-2.5 overflow-y-auto")
          .children(
            ...present.map((section, index) =>
              h.div
                .class(cx("flex shrink-0 flex-col", index > 0 && "hairline-t pt-2.5"))
                .children(section),
            ),
            present.length === 0 && hasEmpty ? options.empty : null,
          ),
      options.footer !== false && options.footer !== null && options.footer !== undefined
        ? options.footer
        : null,
    );
};

/**
 * One labelled `role="group"` section inside a Filter popover, with vertical
 * menu options. Scrolling lives on `uiFilterPopover`'s single body container
 * so coarse-pointer `44px` rows are never sliced inside nested mini-scrollers.
 */
export const uiFilterSection = <
  Msg,
  const Items extends readonly (View.Input<Msg, any> | false | null | undefined)[],
>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly groupAriaLabel?: string;
    readonly items: Items;
  },
) =>
  h.div
    .attr("data-slot", "filter-section")
    .class("flex flex-col gap-1")
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class("px-1.5 text-ui-xs font-medium text-ink-muted")
        .children(options.label),
      h.div
        .attrs({
          "aria-label": options.groupAriaLabel ?? options.label,
          "data-slot": "filter-section-group",
          role: "group",
        })
        .class("flex flex-col gap-0.5")
        .children(...options.items),
    );

/**
 * Structured vertical option row inside a Filter popover.
 * - `mode: "single"`: single-select option with a trailing checkmark when selected.
 * - `mode: "multiple"`: multi-select option with a leading checkbox indicator.
 */
export const uiFilterOption = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly mode: "multiple" | "single";
    readonly selected: boolean;
    readonly onPress: Msg;
    readonly leading?: View.Input<Msg>;
    readonly ariaLabel?: string;
  },
) =>
  Button(h, {
    element: h.button
      .key(options.key)
      .attrs({
        ...(options.ariaLabel === undefined ? {} : { "aria-label": options.ariaLabel }),
        "aria-pressed": options.selected ? "true" : "false",
        "data-mode": options.mode,
        "data-selected": options.selected ? "" : undefined,
        "data-slot": "filter-option",
        type: "button",
      })
      .class(
        cx(
          "flex h-7 w-full max-w-full cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-ui-xs font-medium outline-none transition-[background-color,color] duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
          options.selected ? "bg-control-pressed text-foreground" : "text-ink-muted",
        ),
      ),
    onPress: options.onPress,
    props: {},
  }).children(
    options.mode === "multiple" &&
      h.span
        .attrs({
          "aria-hidden": "true",
          "data-slot": "filter-option-checkbox",
        })
        .class(
          cx(
            "inline-flex size-3.5 shrink-0 items-center justify-center rounded-keycap border transition-colors",
            options.selected
              ? "border-brand bg-brand text-white"
              : "border-hairline-strong bg-transparent",
          ),
        )
        .children(options.selected && icon(h, Check, "size-2.5")),
    options.leading,
    h.span.class("min-w-0 flex-1 truncate").children(options.label),
    options.mode === "single" &&
      h.span
        .attrs({ "aria-hidden": "true", "data-slot": "filter-option-check" })
        .class("inline-flex size-3.5 shrink-0 items-center justify-center text-foreground")
        .children(options.selected && icon(h, Check, "size-3.5")),
  );

/** Right-aligned clear footer at the bottom of a Filter popover. */
export const uiFilterPopoverFooter = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly onClear: Msg;
  },
) =>
  h.div
    .attr("data-slot", "filter-popover-footer")
    .class("hairline-t flex justify-end pt-2")
    .children(
      uiButton(h, {
        onPress: options.onClear,
        size: "xs",
        variant: "ghost",
      }).children(options.label),
    );

/**
 * Standardized active-filters strip rendered directly below a view bar (or
 * sidebar views) on `--card` with a `1px` bottom hairline, removable filter
 * chips, and a right-aligned `Clear` button.
 */
export const uiActiveFiltersBar = <
  Msg,
  const Chips extends readonly (View.Input<Msg, any> | false | null | undefined)[],
>(
  h: Html.H<Msg>,
  options: {
    readonly chips: Chips;
    readonly clearLabel: string;
    readonly onClear: Msg;
    readonly compact?: boolean;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "active-filters-bar")
    .class(
      cx(
        "flex shrink-0 flex-wrap items-center gap-1.5 border-b border-hairline bg-card",
        options.compact === true ? "px-2 py-1.5" : "px-3 py-1.5 md:px-3.5",
        options.className,
      ),
    )
    .children(
      ...options.chips,
      uiButton(h, {
        className: "ml-auto",
        onPress: options.onClear,
        size: "xs",
        variant: "ghost",
      }).children(options.clearLabel),
    );
