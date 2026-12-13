import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { VirtualList as KitVirtualList } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type VirtualListParts = Component.Headless.Parts<typeof KitVirtualList>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const VirtualListViewport = <Msg>(
  h: Html.H<Msg>,
  list: VirtualListParts,
  options: ClassOption = {},
) =>
  list.viewport(
    h.div.class(cn("relative overflow-y-auto overscroll-contain outline-none", options.class)),
  );

export const VirtualListContent = <Msg>(
  h: Html.H<Msg>,
  list: VirtualListParts,
  options: ClassOption = {},
) => list.list(h.div.class(cn("relative w-full", options.class)));

export const VirtualListItem = <Msg>(
  h: Html.H<Msg>,
  list: VirtualListParts,
  options: ClassOption & { readonly index: number },
) =>
  list.item({
    index: options.index,
    element: h.div.class(cn("w-full", options.class)),
  });
