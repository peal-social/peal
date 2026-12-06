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

const toggleBaseClass =
  "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-transparent px-2.5 text-ui-xs font-medium text-ink-tertiary outline-none transition-[background-color,color] duration-150 select-none hover:bg-surface-2 hover:text-ink-muted focus-visible:border-brand-focus focus-visible:ring-1 focus-visible:ring-brand-focus/40 disabled:pointer-events-none disabled:opacity-50 data-[pressed]:bg-surface-3 data-[pressed]:text-foreground";

/** Single stateless toggle button backed by `effect/ui/kit` `Toggle`. */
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
      .class(cx(toggleBaseClass, options.className)),
    onToggle: ({ pressed }) => options.onToggle(pressed),
    props: {
      ...(options.disabled !== undefined ? { disabled: options.disabled } : {}),
      pressed: options.pressed,
    },
  }).children(options.children ?? []);

/**
 * Segmented control or view-mode switcher backed by `effect/ui/kit`
 * `ToggleGroup` (roving single Tab stop + arrow-key navigation).
 */
export const uiToggleGroup = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: readonly string[];
    readonly items: readonly ToggleGroupItemOption[];
    readonly onChange: (value: readonly string[]) => Msg;
    readonly multiple?: boolean;
    readonly disabled?: boolean;
    readonly loopFocus?: boolean;
    readonly variant?: "pill" | "segmented";
    readonly ariaLabel?: string;
    readonly className?: string;
  },
) => {
  const isPill = options.variant === "pill";

  return ToggleGroup(h, {
    key: options.key,
    onEmit: ({ value }) => options.onChange(value),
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
            })
            .class(
              cx(
                isPill
                  ? "inline-flex items-center gap-1"
                  : "hairline inline-flex items-center gap-0.5 rounded-full bg-surface-2/60 p-0.5",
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
                      ? "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-surface-2/60 px-2.5 text-ui-xs font-medium text-ink-tertiary outline-none transition-[background-color,color] duration-150 select-none hover:bg-surface-2 hover:text-ink-muted focus-visible:ring-1 focus-visible:ring-brand-focus/40 disabled:pointer-events-none disabled:opacity-50 data-[pressed]:bg-surface-3 data-[pressed]:text-foreground"
                      : "inline-flex h-6.5 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2.5 text-ui-xs font-medium text-ink-tertiary outline-none transition-[background-color,color] duration-150 select-none hover:text-ink-muted focus-visible:ring-1 focus-visible:ring-brand-focus/40 disabled:pointer-events-none disabled:opacity-50 data-[pressed]:bg-surface-3 data-[pressed]:text-foreground data-[pressed]:shadow-control",
                  ),
                value: item.value,
              })
              .children(
                item.icon !== undefined && icon(h, item.icon, "size-3.5"),
                h.span.children(item.label),
              ),
          ),
        ),
  });
};
