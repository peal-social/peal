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

/** Lays out the switch and its label. A lone label centres on the switch, a described one tops out. */
const switchLayoutClass = (rightAligned: boolean, described: boolean): string => {
  if (rightAligned) {
    return "flex w-full items-center justify-between gap-4 select-none";
  }

  return cx("inline-flex gap-2.5 select-none", described ? "items-start" : "items-center");
};

const renderSwitchCopy = <M>(
  h: Html.H<M>,
  options: Pick<PealSwitchOptions<M>, "description" | "label">,
  rightAligned: boolean,
) =>
  h.span
    .class(cx("space-y-0.5", rightAligned && "min-w-0 flex-1"))
    .children(
      h.span
        .class("block text-[13px] font-medium text-gray-950 dark:text-white")
        .children(options.label),
      options.description !== undefined &&
        h.span
          .class("block text-xs text-gray-500 dark:text-obsidian-400")
          .children(options.description),
    );

/** Calm effectcn-style toggle switch built on `effect/ui/kit`'s `Switch`. */
export const PealSwitch = <M>(h: Html.H<M>, options: PealSwitchOptions<M>) => {
  const rightAligned = options.align === "right";
  const described = options.description !== undefined;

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
            .attrs({
              "aria-label": options.label,
              "data-slot": "switch",
            })
            .class(
              cx(
                "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border-0 p-0.5 transition-colors duration-150",
                !rightAligned && described && "mt-0.5",
                parts.checked ? "bg-[#415eee]" : "bg-gray-300 dark:bg-obsidian-600",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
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

      const copy = renderSwitchCopy(h, options, rightAligned);

      return h.label
        .class(
          cx(
            switchLayoutClass(rightAligned, described),
            options.disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
            options.className,
          ),
        )
        .children(rightAligned ? copy : control, rightAligned ? control : copy);
    },
  });
};
