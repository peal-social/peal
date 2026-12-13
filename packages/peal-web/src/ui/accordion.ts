import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Accordion, AccordionItem } from "effect/ui/kit";
import { ChevronDown } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import { collapsiblePanelClass } from "#ui/surface";

export { Accordion, AccordionItem };

export type AccordionParts = Component.Headless.Parts<typeof Accordion>;
export type AccordionItemParts = Component.Headless.Parts<typeof AccordionItem>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const AccordionRoot = <Msg>(
  h: Html.H<Msg>,
  accordion: AccordionParts,
  options: ClassOption = {},
) =>
  accordion.root(h.div.class(cn("divide-hairline flex flex-col divide-y-[0.5px]", options.class)));

export const AccordionItemRoot = <Msg>(
  h: Html.H<Msg>,
  item: AccordionItemParts,
  options: ClassOption = {},
) => item.root(h.div.class(cn("flex flex-col", options.class)));

const headingTag = <Msg>(h: Html.H<Msg>, level: 2 | 3 | 4 | undefined) => {
  if (level === 2) return h.h2;
  if (level === 4) return h.h4;
  return h.h3;
};

export const AccordionHeader = <Msg>(
  h: Html.H<Msg>,
  item: AccordionItemParts,
  options: ClassOption & { readonly level?: 2 | 3 | 4 | undefined } = {},
) => item.header(headingTag(h, options.level).class(cn("m-0 flex", options.class)));

export const AccordionTrigger = <Msg>(
  h: Html.H<Msg>,
  item: AccordionItemParts,
  options: ClassOption = {},
) =>
  item.trigger(
    h.button.class(
      cn(
        "peal-motion-interactive group flex w-full cursor-pointer items-center justify-between gap-2 " +
          "text-ink-primary py-2.5 text-left text-[13px] font-medium " +
          "hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-45",
        options.class,
      ),
    ),
  );

export const AccordionChevron = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  icon(h, ChevronDown, {
    class: cn(
      "text-ink-tertiary size-3.5 shrink-0 transition-[rotate] duration-[var(--peal-duration-normal)] " +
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
      cn(collapsiblePanelClass, "text-ink-secondary text-[13px] leading-relaxed", options.class),
    ),
  );
