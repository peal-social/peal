import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { VirtualList as KitVirtualList } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type VirtualListParts = Component.Headless.Parts<typeof KitVirtualList>;

interface ClassOption {
  readonly class?: string | undefined;
}

type ViewportElement<Msg, R = never> =
  | Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">
  | Html.Element<Msg, R, Html.EventsOf<"ol">, HTMLOListElement, "ol">
  | Html.Element<Msg, R, Html.EventsOf<"ul">, HTMLUListElement, "ul">;

type TableElement<Msg, R = never> =
  | Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">
  | Html.Element<Msg, R, Html.EventsOf<"table">, HTMLTableElement, "table">;

type ListElement<Msg, R = never> =
  | Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">
  | Html.Element<Msg, R, Html.EventsOf<"ol">, HTMLOListElement, "ol">
  | Html.Element<Msg, R, Html.EventsOf<"tbody">, HTMLTableSectionElement, "tbody">
  | Html.Element<Msg, R, Html.EventsOf<"ul">, HTMLUListElement, "ul">;

type ItemElement<Msg, R = never> =
  | Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">
  | Html.Element<Msg, R, Html.EventsOf<"li">, HTMLLIElement, "li">
  | Html.Element<Msg, R, Html.EventsOf<"tr">, HTMLTableRowElement, "tr">;

export const VirtualListViewport = <Msg, R = never>(
  h: Html.H<Msg>,
  list: VirtualListParts,
  options: ClassOption & { readonly element?: ViewportElement<Msg, R> | undefined } = {},
) =>
  list.viewport(
    (options.element ?? h.div).class(
      cn(
        "relative overflow-y-auto overscroll-contain focus-visible:outline-offset-[-1.5px]",
        options.class,
      ),
    ),
  );

export const VirtualListTable = <Msg, R = never>(
  h: Html.H<Msg>,
  list: VirtualListParts,
  options: ClassOption & { readonly element?: TableElement<Msg, R> | undefined } = {},
) => list.table((options.element ?? h.table).class(cn("w-full border-collapse", options.class)));

export const VirtualListContent = <Msg, R = never>(
  h: Html.H<Msg>,
  list: VirtualListParts,
  options: ClassOption & { readonly element?: ListElement<Msg, R> | undefined } = {},
) => list.list((options.element ?? h.div).class(cn("relative w-full", options.class)));

export const VirtualListItem = <Msg, R = never>(
  h: Html.H<Msg>,
  list: VirtualListParts,
  options: ClassOption & {
    readonly index: number;
    readonly key?: string | undefined;
    readonly element?: ItemElement<Msg, R> | undefined;
  },
) =>
  list.item({
    index: options.index,
    element: (options.element ?? h.div)
      .key(options.key ?? `item-${String(options.index)}`)
      .class(cn("w-full", options.class)),
  });
