import type { Html } from "effect/ui/html";
import { Switch } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export interface PealSwitchOptions<M> {
  readonly checked: boolean;
  readonly className?: string;
  readonly description?: string;
  readonly disabled?: boolean;
  readonly label: string;
  readonly name?: string;
  readonly onToggle: (checked: boolean) => M;
}

/** Accessible toggle switch built on `effect/ui/kit`'s `Switch`. */
export const PealSwitch = <M>(h: Html.H<M>, options: PealSwitchOptions<M>) =>
  Switch(h, {
    onToggle: ({ checked }) => options.onToggle(checked),
    props: {
      checked: options.checked,
      disabled: options.disabled,
      name: options.name,
    },
    view: (parts) =>
      h.label
        .class(
          cx(
            "inline-flex items-start gap-3 select-none",
            options.disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
            options.className,
          ),
        )
        .children(
          parts
            .root(
              h.button.class(
                cx(
                  "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors",
                  "border-neutral-300 bg-neutral-200 data-[checked]:border-[#2840bd] data-[checked]:bg-[#415eee]",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee] focus-visible:ring-offset-1",
                ),
              ),
            )
            .children(
              parts.thumb(
                h.span.class(
                  "pointer-events-none block h-4 w-4 rounded-full bg-white shadow-xs transition-transform translate-x-0.5 data-[checked]:translate-x-4",
                ),
              ),
            ),
          h.span
            .class("space-y-0.5")
            .children(
              h.span.class("block text-sm font-medium text-neutral-900").children(options.label),
              options.description !== undefined &&
                h.span.class("block text-xs text-neutral-500").children(options.description),
            ),
        ),
  });
