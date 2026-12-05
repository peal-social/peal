import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Accordion, AccordionItem } from "effect/ui/kit";
import { Check, ChevronDown } from "lucide";

import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { buttonClasses } from "./primitives";
import { uiSiteIcon, uiSiteMark } from "./site-icons";
import {
  uiPixelFieldCss,
  uiSiteEyebrow,
  uiSiteSectionHeadline,
} from "./site-static";
import {
  RateCardGroupSchema,
  RateCardPlanSchema,
  RateCardRowSchema,
  SiteIconSchema,
  markKey,
} from "./site-types";
import type { RateCardRow } from "./site-types";

const RateCardIslandPropsSchema = Schema.Struct({
  eyebrow: Schema.Struct({
    icon: Schema.optional(SiteIconSchema),
    label: Schema.String,
  }),
  groups: Schema.Array(RateCardGroupSchema),
  headingId: Schema.String,
  note: Schema.optional(
    Schema.Struct({
      link: Schema.optional(
        Schema.Struct({
          href: Schema.String,
          label: Schema.String,
        })
      ),
      text: Schema.String,
    })
  ),
  plans: Schema.Array(RateCardPlanSchema),
  rows: Schema.Array(RateCardRowSchema),
  title: Schema.String,
});

const RateCardModel = Schema.Struct({
  openGroups: Schema.Array(Schema.String),
});

const RateCardMsg = UiSchema.TaggedEnum({
  GroupsChanged: { value: Schema.Array(Schema.String) },
});

const nameCell = "w-1/3 shrink-0 px-6 sm:px-8";
const planCell = "w-1/3 min-w-0 shrink-0 px-6 sm:px-8";

const renderRateRow = <Msg>(
  h: Html.H<Msg>,
  plans: readonly string[],
  row: RateCardRow
) =>
  h.div
    .key(row.name)
    .class("border-border flex items-center border-b py-5")
    .children(
      h.div.class(nameCell).children(
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.p
            .class("text-foreground text-[15px] font-medium")
            .children(row.name),
          row.tag === undefined
            ? null
            : h.span
                .class(
                  "border-border text-muted-foreground inline-flex h-6 items-center gap-1.5 rounded-[4px] border px-2 text-xs"
                )
                .children(
                  ...(row.marks ?? []).map((mark) =>
                    h.span
                      .key(markKey(mark))
                      .class("inline-flex items-center")
                      .children(
                        uiSiteMark(h, mark, "text-muted-foreground size-3.5")
                      )
                  ),
                  h.span.class("ms-0.5 whitespace-nowrap").children(row.tag)
                )
        ),
        row.note === undefined
          ? null
          : h.p.class("text-muted-foreground mt-1.5 text-sm").children(row.note)
      ),
      ...row.values.map((value, index) =>
        h.div
          .key(plans[index] ?? value)
          .class(cx(planCell, "text-foreground text-sm tabular-nums"))
          .children(
            h.span
              .class("flex items-start gap-2")
              .children(
                row.check === true
                  ? icon(h, Check, "text-brand mt-px size-4 shrink-0")
                  : null,
                value
              )
          )
      )
    );

export const RateCardIsland = Html.component({
  message: RateCardMsg,
  model: RateCardModel,
  name: "PealRateCard",
  props: RateCardIslandPropsSchema,
}).make({
  init: () => ({ openGroups: [] }),
  update: {
    GroupsChanged: ($, { value }) => $.evolve({ openGroups: [...value] }),
  },
  view: (h, model) => {
    const { eyebrow, groups, headingId, note, plans, rows, title } = h.props;
    const planNames = plans.map((plan) => plan.name);

    return h.div.attr("data-slot", "rate-card").children(
      h.div
        .class(
          "border-border relative overflow-hidden border-b px-6 py-16 text-center sm:py-20"
        )
        .children(
          uiPixelFieldCss(h),
          h.div
            .class(
              "relative mx-auto flex max-w-3xl flex-col items-center gap-5"
            )
            .children(
              uiSiteEyebrow(h, eyebrow),
              uiSiteSectionHeadline(h, {
                id: headingId,
                title: { text: title },
              })
            )
        ),
      h.div.class("overflow-x-auto").children(
        h.div.class("min-w-[720px]").children(
          h.div.class("border-border flex border-b").children(
            h.div.class(nameCell),
            ...plans.map((plan) =>
              h.div
                .key(plan.name)
                .class(
                  cx(
                    planCell,
                    "border-border flex flex-col gap-4 border-s py-8"
                  )
                )
                .children(
                  h.div
                    .class("flex flex-col gap-1")
                    .children(
                      h.p
                        .class(
                          "text-foreground text-lg font-semibold tracking-[-0.01em]"
                        )
                        .children(plan.name),
                      h.p
                        .class("text-muted-foreground text-sm")
                        .children(plan.line)
                    ),
                  plan.action === undefined
                    ? null
                    : h.a
                        .attr("href", plan.action.href)
                        .class(
                          buttonClasses(
                            plan.action.primary === true
                              ? "default"
                              : "outline",
                            "default",
                            "w-full"
                          )
                        )
                        .children(plan.action.label)
                )
            )
          ),
          ...rows.map((row) => renderRateRow(h, planNames, row)),
          Accordion(h, {
            key: "rate-card-groups",
            onEmit: {
              Toggled: ({ value }) => RateCardMsg.GroupsChanged({ value }),
            },
            props: {
              multiple: true,
              value: [...model.openGroups],
            },
            view: (acc) =>
              acc.root(h.div).children(
                ...groups.map((group, index) => {
                  const isOpen = model.openGroups.includes(group.id);

                  return AccordionItem(h, {
                    key: group.id,
                    props: { index, value: group.id },
                    view: (item) =>
                      item
                        .root(h.div)
                        .children(
                          item
                            .header(h.h3.class("m-0 flex"))
                            .children(
                              item
                                .trigger(
                                  h.button.class(
                                    "border-border hover:bg-accent/60 focus-visible:ring-ring/50 flex flex-1 cursor-pointer items-center gap-4 border-b px-6 py-5 text-start outline-none focus-visible:ring-3 focus-visible:ring-inset sm:px-8"
                                  )
                                )
                                .children(
                                  h.span
                                    .class(
                                      "bg-brand-tint text-brand flex size-10 shrink-0 items-center justify-center rounded-lg"
                                    )
                                    .children(
                                      uiSiteIcon(h, group.icon, "size-5")
                                    ),
                                  h.span
                                    .class("flex min-w-0 flex-1 flex-col gap-1")
                                    .children(
                                      h.span
                                        .class(
                                          "text-foreground text-[15px] font-semibold"
                                        )
                                        .children(group.title),
                                      group.lead === undefined
                                        ? null
                                        : h.span
                                            .class(
                                              "text-muted-foreground max-w-3xl text-sm"
                                            )
                                            .children(group.lead)
                                    ),
                                  icon(
                                    h,
                                    ChevronDown,
                                    cx(
                                      "text-muted-foreground size-5 shrink-0 transition-transform duration-200 motion-reduce:transition-none",
                                      isOpen ? "rotate-180" : undefined
                                    )
                                  )
                                )
                            ),
                          item
                            .panel(h.div)
                            ?.children(
                              ...group.rows.map((row) =>
                                renderRateRow(h, planNames, row)
                              )
                            ) ?? null
                        ),
                  });
                })
              ),
          }),
          note === undefined
            ? null
            : h.p
                .class("text-muted-foreground px-6 py-5 text-sm sm:px-8")
                .children(
                  note.text,
                  note.link === undefined ? null : " ",
                  note.link === undefined
                    ? null
                    : h.a
                        .attr("href", note.link.href)
                        .class(
                          "text-brand-text underline-offset-4 hover:underline"
                        )
                        .children(note.link.label)
                )
        )
      )
    );
  },
});

export const hydrateRateCard = makeIslandHydrator(RateCardIsland);
