import type { Html } from "effect/ui/html";
import { Switch as KitSwitch, type SwitchProps } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { definedAttrs } from "#ui/surface";

type ButtonBuilder<Msg, R = never> = Html.Element<
  Msg,
  R,
  Html.EventsOf<"button">,
  HTMLButtonElement,
  "button"
>;

export type SwitchSize = "sm" | "default";

/**
 * Peal switch built on `effect/ui/kit` `Switch`:
 * - Filled WCAG 1.4.11-compliant pill track (`bg-control` unchecked >= 3.08:1,
 *   `bg-brand` checked >= 3.04:1 across canvas, subtle, and overlay surfaces)
 *   with a crisp pure-white sliding thumb.
 * - `size: "default"` (`32×18px`, `14px` thumb) for Settings & forms.
 * - `size: "sm"` (`28×16px`, `12px` thumb) for compact popovers (`DisplayPopover`).
 */
export const Switch = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly props: SwitchProps;
    readonly size?: SwitchSize | undefined;
    readonly element?: ButtonBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
    readonly onToggle?: ((event: { readonly checked: boolean }) => Msg) | undefined;
  },
) => {
  const isSm = options.size === "sm";
  return KitSwitch(h, {
    props: options.props,
    onToggle: options.onToggle,
    view: (parts) =>
      parts
        .root(
          (options.element ?? h.button)
            .attrs(definedAttrs({ "aria-label": options.label }))
            .class(
              cn(
                "relative inline-flex shrink-0 cursor-pointer items-center rounded-full bg-control p-[2px] " +
                  "transition-[background-color] duration-[var(--peal-duration-fast)] ease-[var(--peal-ease-out)] " +
                  "enabled:hover:bg-[color-mix(in_srgb,var(--peal-border-control)_88%,black)] " +
                  "dark:enabled:hover:bg-[color-mix(in_srgb,var(--peal-border-control)_88%,white)] " +
                  "data-[checked]:bg-brand data-[checked]:enabled:hover:bg-brand-hover " +
                  "dark:data-[checked]:enabled:hover:bg-[color-mix(in_srgb,var(--peal-accent)_88%,white)] " +
                  "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45",
                isSm ? "h-[16px] w-[28px]" : "h-[18px] w-[32px]",
                options.class,
              ),
            ),
        )
        .children(
          parts.thumb(
            h.span.class(
              cn(
                "pointer-events-none block rounded-full bg-white shadow-xs " +
                  "transition-[translate] duration-[var(--peal-duration-fast)] ease-[var(--peal-ease-out)]",
                isSm
                  ? "size-[12px] data-[checked]:translate-x-[12px]"
                  : "size-[14px] data-[checked]:translate-x-[14px]",
              ),
            ),
          ),
        ),
  });
};
