import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { NavigationLinks as KitNavigationLinks } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type NavigationLinksParts = Component.Headless.Parts<typeof KitNavigationLinks>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const NavigationLinksRoot = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationLinksParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  nav.root(h.nav.attr("aria-label", options.label).class(cn("flex items-center", options.class)));

export const NavigationLinksList = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationLinksParts,
  options: ClassOption = {},
) => nav.list(h.ul.class(cn("m-0 flex list-none items-center gap-1 p-0", options.class)));

export const NavigationLinksItem = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationLinksParts,
  options: ClassOption = {},
) => nav.item(h.li.class(cn("inline-flex", options.class)));

export const NavigationLinksLink = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationLinksParts,
  options: ClassOption & {
    readonly href: string;
    readonly active?: boolean | undefined;
  },
) =>
  nav.link({
    active: options.active,
    element: h.a
      .attr("href", options.href)
      .class(
        cn(
          "peal-motion-interactive inline-flex h-7 items-center gap-1.5 rounded-control px-2.5 text-xs " +
            "font-medium whitespace-nowrap text-ink-tertiary no-underline " +
            "hover:bg-surface-active/70 hover:text-ink-primary " +
            "data-[active]:bg-surface-active data-[active]:text-ink-primary",
          options.class,
        ),
      ),
  });
