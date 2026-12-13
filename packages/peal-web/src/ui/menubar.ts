import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Menubar as KitMenubar } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type MenubarParts = Component.Headless.Parts<typeof KitMenubar>;

export const MenubarRoot = <Msg>(
  h: Html.H<Msg>,
  menubar: MenubarParts,
  options: {
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  menubar.root(
    h.div
      .attr("aria-label", options.label)
      .class(
        cn(
          "inline-flex items-center gap-0.5 rounded-row border-[0.5px] border-hairline " +
            "bg-surface-subtle p-1 data-[orientation=vertical]:flex-col",
          options.class,
        ),
      ),
  );
