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
  options: Pick<PealSwitchOptions<M>, "description" | "disabled" | "label">,
  rightAligned: boolean,
) =>
  h.span
    .class(cx("space-y-0.5", rightAligned && "min-w-0 flex-1", options.disabled && "opacity-50"))
    .children(
      h.span.class("block txt-compact-small-plus text-ui-fg-base").children(options.label),
      options.description !== undefined &&
        h.span.class("block txt-xsmall text-ui-fg-subtle").children(options.description),
    );

/** Toggle switch built on `effect/ui/kit`'s `Switch`. */
export const pealSwitch = <M>(h: Html.H<M>, options: PealSwitchOptions<M>) => {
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
                "tap group relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full outline-hidden transition-fg shadow-details-switch-background focus-visible:shadow-details-switch-background-focus disabled:cursor-not-allowed disabled:opacity-50",
                !rightAligned && described && "mt-0.5",
                parts.checked
                  ? "bg-ui-bg-interactive"
                  : "bg-ui-bg-switch-off hover:bg-ui-bg-switch-off-hover",
              ),
            ),
        )
        .children(
          parts.thumb(
            h.span.class(
              cx(
                "pointer-events-none block h-[14px] w-[14px] rounded-full bg-white shadow-details-switch-handle transition-transform",
                parts.checked ? "translate-x-4" : "translate-x-0.5",
              ),
            ),
          ),
        );

      const copy = renderSwitchCopy(h, options, rightAligned);

      return h.label
        .class(
          cx(
            switchLayoutClass(rightAligned, described),
            options.disabled ? "cursor-not-allowed" : "cursor-pointer",
            options.className,
          ),
        )
        .children(rightAligned ? copy : control, rightAligned ? control : copy);
    },
  });
};
