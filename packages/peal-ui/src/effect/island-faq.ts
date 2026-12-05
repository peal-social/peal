import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Accordion, AccordionItem } from "effect/ui/kit";
import { ChevronDown, MessageCircleQuestionMark } from "lucide";

import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { uiPixelFieldCss, uiSiteSectionCounter } from "./site-static";
import { FaqGroupSchema } from "./site-types";

const slashes = "//";
const backslashes = String.raw`\\`;

const FaqSectionIslandPropsSchema = Schema.Struct({
  className: Schema.optional(Schema.String),
  counter: Schema.optional(Schema.String),
  groups: Schema.Array(FaqGroupSchema),
  label: Schema.String,
  lead: Schema.optional(Schema.String),
  title: Schema.Struct({
    muted: Schema.optional(Schema.String),
    text: Schema.String,
  }),
});

const FaqModel = Schema.Struct({
  open: Schema.Array(Schema.String),
});

const FaqMsg = UiSchema.TaggedEnum({
  Changed: { value: Schema.Array(Schema.String) },
});

export const FaqSectionIsland = Html.component({
  message: FaqMsg,
  model: FaqModel,
  name: "PealFaqSection",
  props: FaqSectionIslandPropsSchema,
}).make({
  init: () => ({ open: [] }),
  update: {
    Changed: ($, { value }) => $.evolve({ open: [...value] }),
  },
  view: (h, model) => {
    const { className, counter, groups, label, lead, title } = h.props;

    return h.section
      .attrs({ "aria-labelledby": "faq-heading", "data-slot": "faq-section" })
      .class(cx("mx-auto max-w-6xl", className))
      .children(
        counter === undefined ? null : uiSiteSectionCounter(h, counter),
        h.div.class("border-border grid border-y md:grid-cols-2").children(
          h.div
            .class(
              "border-border relative flex h-40 items-center justify-center overflow-hidden border-b md:h-auto md:min-h-64 md:border-e md:border-b-0"
            )
            .children(
              uiPixelFieldCss(h),
              h.span
                .class(
                  "bg-background border-border text-muted-foreground relative flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 font-mono text-xs tracking-[0.04em]"
                )
                .children(
                  h.span.attr("aria-hidden", "true").children(slashes),
                  icon(
                    h,
                    MessageCircleQuestionMark,
                    "text-foreground size-3.5 shrink-0"
                  ),
                  h.span.children(label),
                  h.span.attr("aria-hidden", "true").children(backslashes)
                )
            ),
          h.div
            .class("flex flex-col justify-center gap-5 px-6 py-16 sm:py-20")
            .children(
              h.h2
                .attr("id", "faq-heading")
                .class(
                  "text-foreground text-[30px] leading-[1.1] font-semibold tracking-[-0.025em] sm:text-[40px]"
                )
                .children(
                  title.text,
                  title.muted === undefined ? null : " ",
                  title.muted === undefined
                    ? null
                    : h.span
                        .class("text-muted-foreground")
                        .children(title.muted)
                ),
              lead === undefined
                ? null
                : h.p
                    .class(
                      "text-muted-foreground max-w-[40rem] text-base sm:text-lg"
                    )
                    .children(lead)
            )
        ),
        ...groups.map((group) =>
          h.div
            .key(group.title)
            .class("border-border grid border-b md:grid-cols-2")
            .children(
              h.h3
                .class(
                  "border-border text-foreground px-6 pt-6 text-[15px] font-semibold md:border-e md:py-6"
                )
                .children(group.title),
              Accordion(h, {
                key: `faq-group-${group.title}`,
                onEmit: {
                  Toggled: ({ value }) => FaqMsg.Changed({ value }),
                },
                props: {
                  multiple: true,
                  value: [...model.open],
                },
                view: (acc) =>
                  acc.root(h.div.class("divide-border divide-y")).children(
                    ...group.questions.map((entry, index) => {
                      const itemKey = `${group.title}::${entry.question}`;
                      const isOpen = model.open.includes(itemKey);

                      return AccordionItem(h, {
                        key: itemKey,
                        props: { index, value: itemKey },
                        view: (item) =>
                          item
                            .root(h.div)
                            .children(
                              item
                                .header(h.h4.class("m-0 flex"))
                                .children(
                                  item
                                    .trigger(
                                      h.button.class(
                                        "text-foreground hover:bg-accent/50 focus-visible:ring-ring/50 flex flex-1 cursor-pointer items-center justify-between gap-4 px-6 py-4 text-start text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-inset"
                                      )
                                    )
                                    .children(
                                      h.span.children(entry.question),
                                      icon(
                                        h,
                                        ChevronDown,
                                        cx(
                                          "text-muted-foreground size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none",
                                          isOpen ? "rotate-180" : undefined
                                        )
                                      )
                                    )
                                ),
                              item
                                .panel(
                                  h.div.class(
                                    "text-muted-foreground px-6 pb-5 text-sm leading-relaxed"
                                  )
                                )
                                ?.children(entry.answer) ?? null
                            ),
                      });
                    })
                  ),
              })
            )
        )
      );
  },
});

export const hydrateFaqSection = makeIslandHydrator(FaqSectionIsland);
