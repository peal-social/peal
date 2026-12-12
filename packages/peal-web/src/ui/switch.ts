import type { Html } from "effect/ui/html";
import { Switch as KitSwitch, type SwitchProps } from "effect/ui/kit";
import { cn } from "#lib/cn";

/**
 * Compact 28×16px Peal switch built on `effect/ui/kit` `Switch` (matching
 * popover display-option switches with Peal brand accent when checked).
 */
export const Switch = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly props: SwitchProps;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
    readonly onToggle?: ((event: { readonly checked: boolean }) => Msg) | undefined;
  },
) =>
  KitSwitch(h, {
    props: options.props,
    onToggle: options.onToggle,
    view: (parts) =>
      parts
        .root(
          h.button
            .attr("aria-label", options.label)
            .class(
              cn(
                "relative inline-flex h-[16px] w-[28px] shrink-0 cursor-pointer items-center rounded-full " +
                  "bg-surface-overlay-active p-[2px] transition-[background-color] duration-120 " +
                  "data-[checked]:bg-brand data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45",
                options.class,
              ),
            ),
        )
        .children(
          parts.thumb(
            h.span.class(
              "pointer-events-none block size-[12px] rounded-full bg-white shadow-xs " +
                "transition-transform duration-120 data-[checked]:translate-x-[12px]",
            ),
          ),
        ),
  });
