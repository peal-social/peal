import type { Html } from "effect/ui/html";
import { Switch } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export interface PealSwitchOptions<M> {
  readonly align?: "left" | "right";
  readonly checked: boolean;
  readonly className?: string;
  readonly description?: string;
  readonly disabled?: boolean;
  readonly label: string;
  readonly name?: string;
  readonly onToggle: (checked: boolean) => M;
}

/** Calm effectcn-style toggle switch built on `effect/ui/kit`'s `Switch`. */
export const PealSwitch = <M>(h: Html.H<M>, options: PealSwitchOptions<M>) => {
  const rightAligned = options.align === "right";

  return Switch(h, {
    onToggle: ({ checked }) => options.onToggle(checked),
    props: {
      checked: options.checked,
      disabled: options.disabled,
      name: options.name,
    },
    view: (parts) => {
      const control = parts
        .root(
          h.button
            .attr("data-slot", "switch")
            .class(
              cx(
                "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border-0 p-0.5 transition-colors duration-150",
                parts.checked ? "bg-[#415eee]" : "bg-gray-200 dark:bg-obsidian-700",
                "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[#415eee]/30",
              ),
            ),
        )
        .children(
          parts.thumb(
            h.span.class(
              cx(
                "pointer-events-none block h-4 w-4 rounded-full bg-white shadow-xs transition-transform duration-150",
                parts.checked ? "translate-x-4" : "translate-x-0",
              ),
            ),
          ),
        );

      const copy = h.span
        .class(cx("space-y-0.5", rightAligned && "min-w-0 flex-1"))
        .children(
          h.span
            .class("block text-[13px] font-medium text-gray-950 dark:text-white")
            .children(options.label),
          options.description !== undefined &&
            h.span
              .class("block text-xs text-gray-500 dark:text-obsidian-500")
              .children(options.description),
        );

      return h.label
        .class(
          cx(
            rightAligned
              ? "flex w-full items-center justify-between gap-4 select-none"
              : "inline-flex items-start gap-2.5 select-none",
            options.disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
            options.className,
          ),
        )
        .children(rightAligned ? copy : control, rightAligned ? control : copy);
    },
  });
};
