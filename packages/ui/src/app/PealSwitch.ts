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
                "relative mt-0.5 inline-flex h-4.5 w-8 shrink-0 items-center rounded-full border-0 p-0.5 transition-colors duration-150",
                parts.checked ? "bg-zinc-900 dark:bg-zinc-100" : "bg-zinc-200 dark:bg-zinc-700",
                "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25",
              ),
            ),
        )
        .children(
          parts.thumb(
            h.span.class(
              cx(
                "pointer-events-none block h-3.5 w-3.5 rounded-full shadow-2xs transition-transform duration-150",
                parts.checked
                  ? "translate-x-3.5 bg-white dark:bg-zinc-950"
                  : "translate-x-0 bg-white",
              ),
            ),
          ),
        );

      const copy = h.span
        .class(cx("space-y-0.5", rightAligned && "min-w-0 flex-1"))
        .children(
          h.span
            .class("block text-[13px] font-medium text-zinc-900 dark:text-zinc-100")
            .children(options.label),
          options.description !== undefined &&
            h.span
              .class("block text-xs text-zinc-500 dark:text-zinc-400")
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
