import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Collapsible as KitCollapsible } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { collapsiblePanelClass } from "#ui/surface";

export type CollapsibleParts = Component.Headless.Parts<typeof KitCollapsible>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const CollapsibleRoot = <Msg>(
  h: Html.H<Msg>,
  collapsible: CollapsibleParts,
  options: ClassOption = {},
) => collapsible.root(h.div.class(cn("flex flex-col", options.class)));

export const CollapsibleTrigger = <Msg>(
  h: Html.H<Msg>,
  collapsible: CollapsibleParts,
  options: ClassOption = {},
) =>
  collapsible.trigger(
    h.button.class(
      cn(
        "peal-motion-interactive inline-flex cursor-pointer items-center gap-1.5 rounded-control " +
          "text-xs font-medium text-ink-tertiary hover:text-ink-primary " +
          "disabled:cursor-not-allowed disabled:opacity-45",
        options.class,
      ),
    ),
  );

export const CollapsiblePanel = <Msg>(
  h: Html.H<Msg>,
  collapsible: CollapsibleParts,
  options: ClassOption = {},
) => collapsible.panel(h.div.class(cn(collapsiblePanelClass, options.class)));
