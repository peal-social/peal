import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { makeTabs, Tabs } from "effect/ui/kit";
import { cn } from "#lib/cn";

export { makeTabs, Tabs };

export type TabsParts = Component.Headless.Parts<typeof Tabs>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const TabsRoot = <Msg>(
  h: Html.H<Msg>,
  tabs: Pick<TabsParts, "root">,
  options: ClassOption = {},
) => tabs.root(h.div.class(cn("w-full", options.class)));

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
        "peal-motion-interactive inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full " +
          "px-2 text-xs font-medium whitespace-nowrap text-ink-tertiary select-none " +
          "hover:text-ink-primary " +
          "data-[active]:bg-surface-overlay-active data-[active]:text-ink-primary " +
          "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        options.class,
      ),
    ),
  });
