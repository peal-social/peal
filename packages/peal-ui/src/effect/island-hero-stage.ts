import { Schema } from "effect";
import type { View } from "effect/ui";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tabs } from "effect/ui/kit";
import { ArrowUpRight } from "lucide";

import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { CodeBlockIsland } from "./island-code-block";
import { pealMark } from "./peal-mark";
import { uiSiteIcon, uiSiteMark } from "./site-icons";
import { uiMockChip } from "./site-static";
import { CodeBlockContentSchema, StageTabSchema } from "./site-types";
import type { ComposerMockProps } from "./site-types";

const HeroStageIslandPropsSchema = Schema.Struct({
  className: Schema.optional(Schema.String),
  code: Schema.optional(CodeBlockContentSchema),
  label: Schema.String,
  tabs: Schema.Array(StageTabSchema),
});

const HeroStageModel = Schema.Struct({
  activeChannel: Schema.String,
  activeTab: Schema.String,
});

const HeroStageMsg = UiSchema.TaggedEnum({
  SelectChannel: { value: Schema.String },
  SelectTab: { value: Schema.String },
});

type HeroStageMsgType = typeof HeroStageMsg.Type;

const renderComposerMock = (
  h: Html.H<HeroStageMsgType>,
  props: ComposerMockProps,
  activeChannel: string
) => {
  const selectedChannel =
    props.channels.find((channel) => channel.value === activeChannel) ??
    props.channels[0];

  const value = selectedChannel?.value ?? "";

  return h.div
    .attr("data-slot", "composer-mock")
    .class(
      cx(
        "bg-card border-border surface-highlight overflow-hidden rounded-xl border",
        props.className
      )
    )
    .children(
      h.div
        .attr("aria-hidden", "true")
        .class("border-border flex items-center gap-3 border-b px-3 py-2")
        .children(
          h.span
            .class("flex gap-1")
            .children(
              h.span.class("border-border-strong size-2 rounded-full border"),
              h.span.class("border-border-strong size-2 rounded-full border"),
              h.span.class("border-border-strong size-2 rounded-full border")
            ),
          h.span
            .class(
              "bg-muted text-muted-foreground min-w-0 flex-1 truncate rounded-[4px] px-2 py-0.5 font-mono text-[11px]"
            )
            .children(props.url)
        ),
      Tabs(h, {
        key: "hero-composer-channels",
        onEmit: {
          Selected: ({ value: next }) =>
            HeroStageMsg.SelectChannel({ value: next }),
        },
        props: {
          tabs: props.channels.map((channel) => ({ value: channel.value })),
          value,
        },
        view: (tabs) =>
          h.div.children(
            h.div
              .class(
                "border-border flex items-center gap-2 overflow-x-auto border-b px-2 py-2"
              )
              .children(
                tabs
                  .list(
                    h.div
                      .attr("aria-label", props.channelsLabel)
                      .class("flex gap-1")
                  )
                  .children(
                    ...props.channels.map((channel) =>
                      tabs
                        .tab({
                          element: h.button.class(
                            "text-muted-foreground hover:text-foreground data-[active]:bg-muted data-[active]:text-foreground focus-visible:ring-ring/50 inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-sm font-medium outline-none focus-visible:ring-3"
                          ),
                          value: channel.value,
                        })
                        .children(uiSiteMark(h, channel.mark), channel.name)
                    )
                  )
              ),
            ...props.channels.map(
              (channel) =>
                tabs
                  .panel({
                    element: h.div.class(
                      "grid outline-none md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
                    ),
                    value: channel.value,
                  })
                  ?.children(
                    h.div
                      .class(
                        "border-border flex min-w-0 flex-col border-b md:border-e md:border-b-0"
                      )
                      .children(
                        h.p
                          .class("text-muted-foreground px-4 pt-3 text-xs")
                          .children(props.textLabel),
                        h.p
                          .class(
                            "text-foreground min-h-28 flex-1 px-4 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]"
                          )
                          .children(channel.text),
                        h.div
                          .class(
                            "border-border flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5"
                          )
                          .children(
                            h.span
                              .class("flex items-center gap-2")
                              .children(
                                h.span
                                  .class(
                                    "text-foreground font-mono text-xs tabular-nums"
                                  )
                                  .children(channel.count),
                                uiMockChip(h, channel.fit)
                              ),
                            h.span
                              .class("flex items-center gap-2")
                              .children(
                                h.span
                                  .class(
                                    "text-muted-foreground font-mono text-xs tabular-nums"
                                  )
                                  .children(props.time),
                                h.span
                                  .attr("aria-hidden", "true")
                                  .class(
                                    "bg-primary text-primary-foreground inline-flex h-7 items-center rounded-[6px] px-2.5 text-xs font-medium"
                                  )
                                  .children(props.action)
                              )
                          )
                      ),
                    h.div
                      .class("bg-muted flex min-w-0 flex-col gap-3 p-4")
                      .children(
                        h.p
                          .class(
                            "text-muted-foreground font-mono text-xs tracking-[0.04em]"
                          )
                          .children(`[ ${props.previewLabel} ]`),
                        h.div
                          .class(
                            "bg-card border-border flex flex-col gap-2 rounded-lg border p-3"
                          )
                          .children(
                            h.div
                              .class("flex items-center gap-2")
                              .children(
                                h.span
                                  .attr("aria-hidden", "true")
                                  .class(
                                    "bg-brand-tint text-brand-text flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                                  )
                                  .children(props.author.initials),
                                h.span
                                  .class("flex min-w-0 flex-col")
                                  .children(
                                    h.span
                                      .class(
                                        "text-foreground truncate text-[13px] font-medium"
                                      )
                                      .children(props.author.name),
                                    h.span
                                      .class(
                                        "text-muted-foreground truncate font-mono text-[11px]"
                                      )
                                      .children(channel.handle)
                                  ),
                                uiSiteMark(
                                  h,
                                  channel.mark,
                                  "text-muted-foreground ms-auto"
                                )
                              ),
                            h.p
                              .class(
                                "text-foreground text-[13px] leading-relaxed [overflow-wrap:anywhere]"
                              )
                              .children(channel.text)
                          )
                      )
                  ) ?? null
            )
          ),
      })
    );
};

export const HeroStageIsland = Html.component({
  message: HeroStageMsg,
  model: HeroStageModel,
  name: "PealHeroStage",
  props: HeroStageIslandPropsSchema,
}).make({
  init: ({ props }) => {
    const [firstTab] = props.tabs;

    const firstChannel =
      firstTab?.content.kind === "composer"
        ? (firstTab.content.composer.channels[0]?.value ?? "")
        : "";

    return {
      activeChannel: firstChannel,
      activeTab: firstTab?.value ?? "",
    };
  },
  update: {
    SelectChannel: ($, { value }) => $.evolve({ activeChannel: value }),
    SelectTab: ($, { value }) => $.evolve({ activeTab: value }),
  },
  view: (h, model) => {
    const { className, code, label, tabs: items } = h.props;

    return h.div
      .attr("data-slot", "hero-stage")
      .class(
        cx(
          "bg-background text-foreground border-border surface-highlight overflow-hidden rounded-[var(--radius-frame)] border",
          className
        )
      )
      .children(
        Tabs(h, {
          key: "hero-stage-tabs",
          onEmit: {
            Selected: ({ value }) => HeroStageMsg.SelectTab({ value }),
          },
          props: {
            tabs: items.map((tab) => ({ value: tab.value })),
            value: model.activeTab,
          },
          view: (tabs) =>
            h.div.children(
              h.div.class("p-2").children(
                tabs
                  .list(
                    h.div
                      .attr("aria-label", label)
                      .class("bg-muted grid grid-cols-2 gap-1 rounded-lg p-1")
                  )
                  .children(
                    ...items.map((tab) =>
                      tabs
                        .tab({
                          element: h.button.class(
                            "text-muted-foreground hover:text-foreground data-[active]:bg-card data-[active]:text-foreground data-[active]:border-border focus-visible:ring-ring/50 inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-transparent px-3 text-sm font-medium outline-none focus-visible:ring-3"
                          ),
                          value: tab.value,
                        })
                        .children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class(
                              cx(
                                "flex size-5 items-center justify-center rounded-[4px]",
                                tab.tile === "ink"
                                  ? "bg-primary"
                                  : "bg-card border-border border"
                              )
                            )
                            .children(pealMark(h, "size-3.5")),
                          tab.label
                        )
                    )
                  )
              ),
              ...items.map((tab) => {
                let stageBody: View.Input<HeroStageMsgType> = null;

                if (tab.content.kind === "composer") {
                  stageBody = h.div
                    .class("p-3 sm:p-4")
                    .children(
                      renderComposerMock(
                        h,
                        tab.content.composer,
                        model.activeChannel
                      )
                    );
                } else if (code !== undefined) {
                  stageBody = CodeBlockIsland(h, {
                    key: "hero-code-block",
                    props: {
                      ...code,
                      className: "rounded-none border-0",
                    },
                  });
                }

                return (
                  tabs
                    .panel({
                      element: h.div.class(
                        "border-border border-t outline-none"
                      ),
                      value: tab.value,
                    })
                    ?.children(
                      stageBody,
                      h.ul
                        .attr("aria-label", tab.chipsLabel)
                        .class(
                          "border-border flex flex-wrap gap-2 border-t p-3 sm:px-4"
                        )
                        .children(
                          ...tab.chips.map((chip) =>
                            h.li.key(chip.href + chip.label).children(
                              h.a
                                .attr("href", chip.href)
                                .class(
                                  "bg-card border-border text-foreground hover:bg-accent focus-visible:ring-ring/50 group/chip inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[13px] font-medium outline-none focus-visible:ring-3"
                                )
                                .children(
                                  uiSiteIcon(
                                    h,
                                    chip.icon,
                                    "text-muted-foreground size-3.5 shrink-0"
                                  ),
                                  chip.label,
                                  icon(
                                    h,
                                    ArrowUpRight,
                                    "text-muted-foreground size-3 shrink-0 transition-transform group-hover/chip:translate-x-px group-hover/chip:-translate-y-px motion-reduce:transition-none"
                                  )
                                )
                            )
                          )
                        )
                    ) ?? null
                );
              })
            ),
        })
      );
  },
});

export const hydrateHeroStage = makeIslandHydrator(HeroStageIsland);
