import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Accordion as KitAccordion, AccordionItem as KitAccordionItem } from "effect/ui/kit";
import { ChevronDown } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import { collapsiblePanelClass } from "#ui/surface";

export type AccordionParts = Component.Headless.Parts<typeof KitAccordion>;
export type AccordionItemParts = Component.Headless.Parts<typeof KitAccordionItem>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const AccordionRoot = <Msg>(
  h: Html.H<Msg>,
  accordion: AccordionParts,
  options: ClassOption = {},
) =>
  accordion.root(h.div.class(cn("flex flex-col divide-y-[0.5px] divide-hairline", options.class)));

export const AccordionItemRoot = <Msg>(
  h: Html.H<Msg>,
  item: AccordionItemParts,
  options: ClassOption = {},
) => item.root(h.div.class(cn("flex flex-col", options.class)));

export const AccordionHeader = <Msg>(
  h: Html.H<Msg>,
  item: AccordionItemParts,
  options: ClassOption & { readonly level?: 2 | 3 | 4 | undefined } = {},
) => {
  const heading = options.level === 2 ? h.h2 : options.level === 4 ? h.h4 : h.h3;
  return item.header(heading.class(cn("m-0 flex", options.class)));
};

export const AccordionTrigger = <Msg>(
  h: Html.H<Msg>,
  item: AccordionItemParts,
  options: ClassOption = {},
) =>
  item.trigger(
    h.button.class(
      cn(
        "peal-motion-interactive group flex w-full cursor-pointer items-center justify-between gap-2 " +
          "py-2.5 text-left text-[13px] font-medium text-ink-primary " +
          "hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-45",
        options.class,
      ),
    ),
  );

export const AccordionChevron = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  icon(h, ChevronDown, {
    class: cn(
      "size-3.5 shrink-0 text-ink-tertiary transition-[rotate] duration-[var(--peal-duration-normal)] " +
        "ease-[var(--peal-ease-out)] group-data-[panel-open]:rotate-180",
      options.class,
    ),
  });

export const AccordionPanel = <Msg>(
  h: Html.H<Msg>,
  item: AccordionItemParts,
  options: ClassOption = {},
) =>
  item.panel(
    h.div.class(
      cn(collapsiblePanelClass, "text-[13px] leading-relaxed text-ink-secondary", options.class),
    ),
  );
