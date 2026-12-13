import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { CheckboxGroup as KitCheckboxGroup } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { definedAttrs } from "#ui/surface";

export type CheckboxGroupParts = Component.Headless.Parts<typeof KitCheckboxGroup>;

type DivBuilder<Msg, R = never> = Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">;

export const CheckboxGroupRoot = <Msg, R = never>(
  h: Html.H<Msg>,
  group: CheckboxGroupParts,
  options: {
    readonly element?: DivBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
    readonly orientation?: "vertical" | "horizontal" | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  group.root(
    (options.element ?? h.div)
      .attrs(definedAttrs({ "aria-label": options.label }))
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
