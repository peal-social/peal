const cardClass =
  "group/card bg-card text-card-foreground border-border flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl border py-(--card-spacing) text-sm [--card-spacing:--spacing(6)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(4)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl";

const cardHeaderClass =
  "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)";

const cardTitleClass =
  "font-heading text-[15px] leading-snug font-semibold group-data-[size=sm]/card:text-sm";

const cardDescriptionClass = "text-muted-foreground text-sm";

const cardActionClass =
  "col-start-2 row-span-2 row-start-1 self-start justify-self-end";

const cardContentClass = "px-(--card-spacing)";

const cardFooterClass =
  "bg-muted/50 flex items-center rounded-b-xl border-t border-border p-(--card-spacing)";

export {
  cardActionClass,
  cardClass,
  cardContentClass,
  cardDescriptionClass,
  cardFooterClass,
  cardHeaderClass,
  cardTitleClass,
};
