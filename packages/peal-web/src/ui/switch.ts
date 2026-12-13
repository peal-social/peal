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

/**
 * Compact 28×16px Peal switch built on `effect/ui/kit` `Switch` (matching
 * popover display-option switches with Peal brand accent when checked).
 */
export const Switch = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly props: SwitchProps;
    readonly element?: ButtonBuilder<Msg, R> | undefined;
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
          (options.element ?? h.button)
            .attrs(definedAttrs({ "aria-label": options.label }))
            .class(
              cn(
                "relative inline-flex h-[16px] w-[28px] shrink-0 cursor-pointer items-center rounded-full " +
                  "bg-canvas p-[2px] ring-1 ring-inset ring-ink-tertiary transition-[background-color,box-shadow] duration-[var(--peal-duration-fast)] " +
                  "data-[checked]:bg-brand data-[checked]:ring-0 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45",
                options.class,
              ),
            ),
        )
        .children(
          parts.thumb(
            h.span.class(
              "pointer-events-none block size-[12px] rounded-full bg-ink-tertiary " +
                "transition-[translate,background-color] duration-[var(--peal-duration-fast)] ease-[var(--peal-ease-out)] " +
                "data-[checked]:translate-x-[12px] data-[checked]:bg-white data-[checked]:shadow-xs",
            ),
          ),
        ),
  });
