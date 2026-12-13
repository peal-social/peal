import type { Html } from "effect/ui/html";
import { ChevronRight, MoreHorizontal } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";

interface ClassOption {
  readonly class?: string | undefined;
}

export const Breadcrumb = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & { readonly label?: string | undefined } = {},
) => h.nav.attr("aria-label", options.label ?? "Breadcrumb").class(cn(options.class));

export const BreadcrumbList = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.ol.class(
    cn(
      "text-ink-tertiary m-0 flex list-none flex-wrap items-center gap-1.5 p-0 text-xs",
      options.class,
    ),
  );

export const BreadcrumbItem = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.li.class(cn("inline-flex min-w-0 items-center gap-1.5", options.class));

export const BreadcrumbLink = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & { readonly href?: string | undefined } = {},
) =>
  h.a
    .attr("href", options.href)
    .class(
      cn(
        "peal-motion-interactive text-ink-tertiary hover:text-ink-primary truncate no-underline",
        options.class,
      ),
    );

export const BreadcrumbPage = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.span
    .attrs({ role: "link", "aria-disabled": "true", "aria-current": "page" })
    .class(cn("text-ink-primary truncate font-medium", options.class));

export const BreadcrumbSeparator = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.li
    .attrs({ role: "presentation", "aria-hidden": "true" })
    .class(cn("text-ink-quaternary inline-flex shrink-0 items-center", options.class))
    .children(icon(h, ChevronRight, { class: "size-3" }));

export const BreadcrumbEllipsis = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  h.span
    .class(cn("text-ink-tertiary inline-flex size-5 items-center justify-center", options.class))
    .children(
      icon(h, MoreHorizontal, { class: "size-3.5" }),
      h.span.class("sr-only").children(options.label ?? "More"),
    );
