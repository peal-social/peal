import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { CheckboxGroup as KitCheckboxGroup } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type CheckboxGroupParts = Component.Headless.Parts<typeof KitCheckboxGroup>;

export const CheckboxGroupRoot = <Msg>(
  h: Html.H<Msg>,
  group: CheckboxGroupParts,
  options: {
    readonly label?: string | undefined;
    readonly orientation?: "vertical" | "horizontal" | undefined;
    readonly class?: string | undefined;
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
