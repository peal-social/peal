import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { VirtualGrid as KitVirtualGrid } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type VirtualGridParts = Component.Headless.Parts<typeof KitVirtualGrid>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const VirtualGridViewport = <Msg>(
  h: Html.H<Msg>,
  grid: VirtualGridParts,
  options: ClassOption = {},
) =>
  grid.viewport(
    h.div.class(
      cn(
        "relative overflow-auto overscroll-contain focus-visible:outline-offset-[-1.5px]",
        options.class,
      ),
    ),
  );

export const VirtualGridRoot = <Msg>(
  h: Html.H<Msg>,
  grid: VirtualGridParts,
  options: ClassOption = {},
) => grid.grid(h.div.class(cn("relative", options.class)));

export const VirtualGridBody = <Msg>(
  h: Html.H<Msg>,
  grid: VirtualGridParts,
  options: ClassOption = {},
) => grid.body(h.div.class(cn("relative", options.class)));

export const VirtualGridRow = <Msg>(
  h: Html.H<Msg>,
  grid: VirtualGridParts,
  options: ClassOption & {
    readonly index: number;
    readonly key?: string | undefined;
  },
) =>
  grid.row({
    index: options.index,
    element: h.div
      .key(options.key ?? `row-${String(options.index)}`)
      .class(cn("flex items-stretch", options.class)),
  });

export const VirtualGridCell = <Msg>(
  h: Html.H<Msg>,
  grid: VirtualGridParts,
  options: ClassOption & {
    readonly index: number;
    readonly key?: string | undefined;
  },
) =>
  grid.cell({
    index: options.index,
    element: h.div
      .key(options.key ?? `cell-${String(options.index)}`)
      .class(cn("min-w-0", options.class)),
  });
