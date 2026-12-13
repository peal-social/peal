import type { Html } from "effect/ui/html";
import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";

interface ClassOption {
  readonly class?: string | undefined;
}

export const Pagination = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  h.nav
    .attr("aria-label", options.label ?? "Pagination")
    .class(cn("mx-auto flex w-full justify-center", options.class));

export const PaginationContent = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.ul.class(cn("m-0 flex list-none flex-row items-center gap-1 p-0", options.class));

export const PaginationItem = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.li.class(cn("inline-flex", options.class));

export const PaginationButton = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & {
    readonly active?: boolean | undefined;
    readonly disabled?: boolean | undefined;
    readonly label?: string | undefined;
    readonly onPress?: Msg | undefined;
  } = {},
) =>
  Button(h, {
    variant: options.active === true ? "pill" : "ghost",
    size: "sm",
    class: cn(
      "min-w-7 px-2 tabular-nums",
      options.active === true && "text-ink-primary",
      options.class,
    ),
    ...(options.disabled === true ? { props: { disabled: true } } : {}),
    onPress: options.onPress,
  }).attrs({
    "aria-label": options.label,
    "aria-current": options.active === true ? "page" : undefined,
  });

export const PaginationPrevious = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & {
    readonly label?: string | undefined;
    readonly disabled?: boolean | undefined;
    readonly onPress?: Msg | undefined;
  } = {},
) =>
  Button(h, {
    variant: "ghost",
    size: "sm",
    class: cn("gap-1 px-2", options.class),
    ...(options.disabled === true ? { props: { disabled: true } } : {}),
    onPress: options.onPress,
  })
    .attr("aria-label", options.label ?? "Previous page")
    .children(
      icon(h, ChevronLeft, { class: "size-3.5" }),
      h.span.children(options.label ?? "Previous"),
    );

export const PaginationNext = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & {
    readonly label?: string | undefined;
    readonly disabled?: boolean | undefined;
    readonly onPress?: Msg | undefined;
  } = {},
) =>
  Button(h, {
    variant: "ghost",
    size: "sm",
    class: cn("gap-1 px-2", options.class),
    ...(options.disabled === true ? { props: { disabled: true } } : {}),
    onPress: options.onPress,
  })
    .attr("aria-label", options.label ?? "Next page")
    .children(
      h.span.children(options.label ?? "Next"),
      icon(h, ChevronRight, { class: "size-3.5" }),
    );

export const PaginationEllipsis = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  h.span
    .attr("aria-hidden", "true")
    .class(cn("inline-flex size-7 items-center justify-center text-ink-tertiary", options.class))
    .children(
      icon(h, MoreHorizontal, { class: "size-3.5" }),
      h.span.class("sr-only").children(options.label ?? "More pages"),
    );
