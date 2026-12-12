import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Tabs as KitTabs } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type TabsParts = Component.Headless.Parts<typeof KitTabs>;

interface ClassOption {
  readonly class?: string | undefined;
}

/**
 * Full-pill segmented tab rail used inside Display popovers and Split Inspector.
 */
export const TabsList = <Msg>(h: Html.H<Msg>, tabs: TabsParts, options: ClassOption = {}) =>
  tabs.list(
    h.div.class(
      cn(
        "relative inline-flex items-center gap-0.5 rounded-full bg-surface-overlay-control p-0.5",
        options.class,
      ),
    ),
  );

export const TabsTab = <Msg>(
  h: Html.H<Msg>,
  tabs: TabsParts,
  options: ClassOption & { readonly value: string },
) =>
  tabs.tab({
    value: options.value,
    element: h.button.class(
      cn(
        "inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full " +
          "px-2.5 text-xs font-medium whitespace-nowrap text-ink-tertiary outline-none select-none " +
          "transition-[background-color,color] duration-120 hover:text-ink-primary " +
          "data-[active]:bg-surface-overlay-active data-[active]:text-ink-primary " +
          "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        options.class,
      ),
    ),
  });
