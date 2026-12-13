import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Checkbox as KitCheckbox } from "effect/ui/kit";
import { Check, Minus } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import { definedAttrs } from "#ui/surface";

export type CheckboxParts = Component.Headless.Parts<typeof KitCheckbox>;

type ButtonBuilder<Msg, R = never> = Html.Element<
  Msg,
  R,
  Html.EventsOf<"button">,
  HTMLButtonElement,
  "button"
>;

/**
 * Styled root & indicator helpers for `effect/ui/kit` `Checkbox`.
 */
export const CheckboxRoot = <Msg, R = never>(
  h: Html.H<Msg>,
  checkbox: CheckboxParts,
  options: {
    readonly element?: ButtonBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  checkbox
    .root(
      (options.element ?? h.button)
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(
          cn(
            "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] " +
              "border border-control bg-transparent text-brand-foreground " +
              "transition-[background-color,border-color] duration-[var(--peal-duration-fast)] " +
              "hover:border-ink-secondary " +
              "data-[checked]:border-brand data-[checked]:bg-brand " +
              "data-[indeterminate]:border-brand data-[indeterminate]:bg-brand " +
              "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45",
            options.class,
          ),
        ),
    )
    .children(
      checkbox
        .indicator(
          h.span.class(
            "inline-flex items-center justify-center opacity-0 transition-opacity duration-[var(--peal-duration-fast)] " +
              "data-[checked]:opacity-100 data-[indeterminate]:opacity-100",
          ),
        )
        .children(
          icon(h, checkbox.indeterminate ? Minus : Check, {
            class: "size-3",
            strokeWidth: 2.5,
          }),
        ),
    );
