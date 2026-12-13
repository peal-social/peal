import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { makeToggleGroup, ToggleGroup } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { toggleClass, type ToggleSize, type ToggleVariant } from "#ui/toggle";

export { makeToggleGroup, ToggleGroup };

export type ToggleGroupParts = Component.Headless.Parts<typeof ToggleGroup>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const ToggleGroupRoot = <Msg>(
  h: Html.H<Msg>,
  group: ToggleGroupParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  group.root(
    h.div
      .attr("aria-label", options.label)
      .class(
        cn(
          "inline-flex items-center gap-0.5 rounded-control bg-surface-subtle p-0.5 " +
            "data-[orientation=vertical]:flex-col",
          options.class,
        ),
      ),
  );

export const ToggleGroupItem = <Msg>(
  h: Html.H<Msg>,
  group: ToggleGroupParts,
  options: ClassOption & {
    readonly value: string;
    readonly variant?: ToggleVariant | undefined;
    readonly size?: ToggleSize | undefined;
  },
) =>
  group.item({
    value: options.value,
    element: h.button.key(options.value).class(
      toggleClass({
        variant: options.variant ?? "default",
        size: options.size ?? "sm",
        class: options.class,
      }),
    ),
  });
