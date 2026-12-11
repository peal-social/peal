import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Toggle, ToggleGroup } from "effect/ui/kit";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";

export interface ToggleGroupItemOption {
  readonly value: string;
  readonly label: string;
  readonly icon?: IconNode;
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
}

// DESIGN.md, Tabs and segmented controls. The current state comes from the
// kit (data-pressed on a toggle, data-active on a tab) or from aria-current
// on a link, so a state change never rebuilds the class string.
const currentStateClass =
  "aria-[current=page]:bg-control-pressed aria-[current=page]:text-foreground aria-[current=page]:shadow-control-ring-pressed data-[active]:bg-control-pressed data-[active]:text-foreground data-[active]:shadow-control-ring-pressed data-[pressed]:bg-control-pressed data-[pressed]:text-foreground data-[pressed]:shadow-control-ring-pressed";

const tabStateCoreClass =
  "cursor-pointer items-center justify-center font-medium whitespace-nowrap text-ink-muted outline-none select-none transition-[background-color,color,box-shadow] duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus disabled:pointer-events-none disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0";

const tabStateClass = cx("gap-1.5 text-ui-xs", tabStateCoreClass);

/**
 * A view tab: a `28px` pill on its own, `0 10px` of padding, `mini` text at
 * weight `500`. At rest it is transparent with `--ink-muted` text and the
 * secondary ring; the current one takes the `--control-pressed` fill, the
 * pressed ring and `--foreground` text.
 */
export const viewTabClass = cx(
  "inline-flex h-7 shrink-0 rounded-full px-2.5 shadow-control-ring",
  tabStateClass,
  currentStateClass,
);

/**
 * A compact segmented view tab (`uiViewTabs` with `variant: "segmented"`, used
 * in narrow `244px` contextual sidebars like Inbox): `28px` tall, `5px` radius,
 * `micro` text, tight `4px` padding and `2px` gap so three localized tabs with
 * non-zero counts fit on one row with zero label truncation in EN and FR.
 */
export const viewTabSegmentedClass = cx(
  "inline-flex h-7 flex-auto min-w-0 gap-0.5 rounded-segmented px-1 text-micro",
  tabStateCoreClass,
  currentStateClass,
);

/**
 * A segmented control's item: `32px` tall, `5px` radius, transparent until it
 * is selected, then the `--control-pressed` fill and the pressed ring.
 */
export const segmentedItemClass = cx(
  "inline-flex h-8 min-w-0 rounded-segmented px-2.5",
  tabStateClass,
  currentStateClass,
);

/**
 * A segmented control's item in a toolbar (the calendar's Month, Week and
 * Day): the toolbar's `28px`, otherwise as `segmentedItemClass`.
 */
export const segmentedToolbarItemClass = cx(
  "inline-flex h-7 min-w-0 rounded-segmented px-2.5",
  tabStateClass,
  currentStateClass,
);

/** The sidebar's compact segmented control (the theme switch): `28px` icon items. */
export const segmentedCompactItemClass = cx(
  "inline-flex size-7 rounded-segmented",
  tabStateClass,
  currentStateClass,
);

/** The row of view tabs: separate pills `6px` apart, no track. */
export const viewTabListClass = "inline-flex items-center gap-1.5";

/** Compact single-line segmented view-tab strip (`2px` apart, full width). */
export const viewTabSegmentedListClass = "flex w-full min-w-0 flex-nowrap items-center gap-0.5";

/** The segmented control's track: transparent, equal items `2px` apart. */
export const segmentedListClass = (fullWidth: boolean): string =>
  cx(fullWidth ? "grid w-full" : "inline-grid", "auto-cols-fr grid-flow-col gap-0.5");

/** Single stateless toggle button backed by `effect/ui/kit` `Toggle`, drawn as a view tab. */
export const uiToggle = <Msg, C extends View.Children<Msg> = []>(
  h: Html.H<Msg>,
  options: {
    readonly pressed: boolean;
    readonly onToggle: (pressed: boolean) => Msg;
    readonly disabled?: boolean;
    readonly ariaLabel?: string;
    readonly title?: string;
    readonly className?: string;
    readonly children?: C;
  },
) =>
  Toggle(h, {
    element: h.button
      .attrs({
        ...(options.ariaLabel !== undefined ? { "aria-label": options.ariaLabel } : {}),
        "data-slot": "toggle",
        ...(options.title !== undefined ? { title: options.title } : {}),
      })
      .class(cx(viewTabClass, options.className)),
    onToggle: ({ pressed }) => options.onToggle(pressed),
    props: {
      ...(options.disabled !== undefined ? { disabled: options.disabled } : {}),
      pressed: options.pressed,
    },
  }).children(options.children ?? []);

/**
 * A single choice among a few, backed by `effect/ui/kit` `ToggleGroup`
 * (roving single Tab stop, arrow keys, `aria-pressed`). `segmented` (the
 * default) is the segmented control, full width unless `fullWidth: false`;
 * `pill` draws the items as view tabs, for the filters of a view bar; `size:
 * "toolbar"` gives the segmented items the toolbar's `28px`.
 */
export const uiToggleGroup = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: readonly string[];
    readonly items: readonly ToggleGroupItemOption[];
    readonly onChange: (value: readonly string[]) => Msg;
    readonly multiple?: boolean;
    /**
     * Prevent deselecting the last active item back to `[]`. Defaults to `true`
     * for single-select groups (`multiple !== true`) and `false` for multi-select.
     */
    readonly disallowEmpty?: boolean;
    readonly disabled?: boolean;
    readonly loopFocus?: boolean;
    readonly variant?: "pill" | "segmented";
    readonly fullWidth?: boolean;
    /** `toolbar`: `28px` segmented items, for a toolbar line. */
    readonly size?: "default" | "toolbar";
    readonly ariaLabel?: string;
    readonly className?: string;
  },
) => {
  const isPill = options.variant === "pill";
  const disallowEmpty = options.disallowEmpty ?? options.multiple !== true;

  return ToggleGroup(h, {
    key: options.key,
    onEmit: ({ value }) =>
      disallowEmpty && value.length === 0 ? undefined : options.onChange(value),
    props: {
      ...(options.disabled !== undefined ? { disabled: options.disabled } : {}),
      items: options.items.map((item) => ({
        ...(item.disabled !== undefined ? { disabled: item.disabled } : {}),
        value: item.value,
      })),
      ...(options.loopFocus !== undefined ? { loopFocus: options.loopFocus } : { loopFocus: true }),
      ...(options.multiple !== undefined ? { multiple: options.multiple } : {}),
      value: [...options.value],
    },
    view: (group) =>
      group
        .root(
          h.div
            .attrs({
              ...(options.ariaLabel !== undefined ? { "aria-label": options.ariaLabel } : {}),
              "data-slot": "toggle-group",
              "data-variant": isPill ? "pill" : "segmented",
            })
            .class(
              cx(
                isPill ? viewTabListClass : segmentedListClass(options.fullWidth !== false),
                options.className,
              ),
            ),
        )
        .children(
          ...options.items.map((item) =>
            group
              .item({
                element: h.button
                  .attrs({
                    ...(item.ariaLabel !== undefined ? { "aria-label": item.ariaLabel } : {}),
                    "data-slot": "toggle-group-item",
                  })
                  .class(
                    isPill
                      ? viewTabClass
                      : options.size === "toolbar"
                        ? segmentedToolbarItemClass
                        : segmentedItemClass,
                  ),
                value: item.value,
              })
              .children(
                item.icon !== undefined && icon(h, item.icon, "size-3.5"),
                h.span.class("truncate").children(item.label),
              ),
          ),
        ),
  });
};
