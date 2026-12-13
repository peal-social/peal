import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { RadioGroup as KitRadioGroup } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type RadioGroupParts = Component.Headless.Parts<typeof KitRadioGroup>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const RadioGroupRoot = <Msg>(
  h: Html.H<Msg>,
  group: RadioGroupParts,
  options: ClassOption & {
    readonly label?: string | undefined;
    readonly orientation?: "vertical" | "horizontal" | undefined;
  } = {},
) =>
  group.root(
    h.div
      .attr("aria-label", options.label)
      .class(
        cn(
          "flex gap-2 data-[disabled]:opacity-50",
          options.orientation === "horizontal"
            ? "flex-row flex-wrap items-center gap-3"
            : "flex-col",
          options.class,
        ),
      ),
  );

export const RadioGroupItem = <Msg>(
  h: Html.H<Msg>,
  group: RadioGroupParts,
  options: ClassOption & {
    readonly value: string;
    readonly label?: string | undefined;
  },
) =>
  group
    .radio({
      value: options.value,
      element: h.button
        .key(options.value)
        .attr("aria-label", options.label)
        .class(
          cn(
            "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full " +
              "border border-control bg-transparent " +
              "transition-[background-color,border-color] duration-[var(--peal-duration-fast)] " +
              "hover:border-ink-secondary data-[checked]:border-brand data-[checked]:bg-brand " +
              "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45",
            options.class,
          ),
        ),
    })
    .children(
      group.indicator({
        value: options.value,
        element: h.span.class(
          "size-1.5 rounded-full bg-white transition-[opacity,scale] duration-[var(--peal-duration-fast)] " +
            "data-[starting-style]:scale-50 data-[starting-style]:opacity-0 " +
            "data-[ending-style]:scale-50 data-[ending-style]:opacity-0",
        ),
      }),
    );
