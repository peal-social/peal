import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AlertCircle, Check, ShieldCheck } from "lucide";
import { Platform } from "peal-domain-social-accounts/Platform";
import { PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Popover, PopoverPopup, PopoverPortal, PopoverPositioner } from "#ui/popover";

const RuleStatusSchema = Schema.Literals(["ok", "warning", "error"]);

export const ComposerRuleItemSchema = Schema.Struct({
  id: Schema.String,
  platform: Schema.NullOr(Platform),
  title: Schema.String,
  metric: Schema.optionalKey(Schema.String),
  detail: Schema.optionalKey(Schema.String),
  status: RuleStatusSchema,
});
export type ComposerRuleItem = typeof ComposerRuleItemSchema.Type;

const ComposerRulesPopoverProps = Schema.Struct({
  open: Schema.Boolean,
  triggerPlatform: Schema.NullOr(Platform),
  triggerText: Schema.String,
  triggerVariant: Schema.optionalKey(Schema.Literals(["pill", "icon"])),
  side: Schema.optionalKey(Schema.Literals(["top", "bottom"])),
  status: RuleStatusSchema,
  heading: Schema.String,
  items: Schema.Array(ComposerRuleItemSchema),
});

const ComposerRulesPopoverMsg = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
});

const ComposerRulesPopoverEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
});

/**
 * Quiet, zero-overload `24px` composer constraints pill that opens a clean
 * floating checklist of per-platform (Posts) or per-site (Blogs) limits.
 * Replaces inline warning banners inside the writing canvas so authors write
 * without distraction while seeing live status at a glance.
 */
export const ComposerRulesPopover = Html.component({
  name: "ComposerRulesPopover",
  restore: false,
  props: ComposerRulesPopoverProps,
  model: Schema.Null,
  message: ComposerRulesPopoverMsg,
  events: ComposerRulesPopoverEvents,
}).make({
  init: () => null,
  update: {
    RequestedOpen: ($) => $.emit(ComposerRulesPopoverEvents.RequestedOpen()),

    RequestedClose: ($) => $.emit(ComposerRulesPopoverEvents.RequestedClose()),
  },
  view: (h) => {
    const issueCount = h.props.items.filter((item) => item.status !== "ok").length;
    let triggerTone =
      "border-hairline bg-surface-overlay-control text-ink-secondary hover:bg-surface-overlay-active hover:text-ink-primary";
    let summaryTone = "text-success-text";
    if (issueCount > 0) {
      summaryTone = h.props.status === "error" ? "text-danger-text" : "text-warning-text";
    }
    let statusDotClass = "bg-success-text";
    if (h.props.status === "error") {
      triggerTone = "border-danger-text/45 bg-danger-soft/75 text-danger-text hover:bg-danger-soft";
      statusDotClass = "bg-danger-text";
    } else if (h.props.status === "warning") {
      triggerTone =
        "border-warning-text/40 bg-warning-soft/70 text-warning-text hover:bg-warning-soft";
      statusDotClass = "bg-warning-text";
    }

    const isIconVariant = h.props.triggerVariant === "icon";
    let iconTriggerTone =
      "border-transparent bg-transparent text-ink-tertiary hover:bg-surface-active hover:text-ink-primary";
    if (h.props.status === "error") {
      iconTriggerTone =
        "border-danger-text/45 bg-danger-soft/75 text-danger-text hover:bg-danger-soft";
    } else if (h.props.status === "warning") {
      iconTriggerTone =
        "border-warning-text/40 bg-warning-soft/70 text-warning-text hover:bg-warning-soft";
    }

    return Popover(h, {
      key: "composer-rules-popover",
      props: {
        open: h.props.open,
        side: h.props.side ?? "top",
        align: "end",
        sideOffset: 6,
      },
      onEmit: {
        RequestedOpen: () => ComposerRulesPopoverMsg.RequestedOpen(),
        RequestedClose: () => ComposerRulesPopoverMsg.RequestedClose(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("inline-flex").children(
          isIconVariant
            ? popover
                .trigger({
                  element: h.button
                    .attrs({
                      type: "button",
                      "aria-label": t("composer.rules.label"),
                      title: h.props.heading,
                    })
                    .class(
                      cn(
                        "relative inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-full " +
                          "border-[0.5px] text-[11px] font-medium whitespace-nowrap tabular-nums " +
                          "transition-[background-color,border-color,color] duration-120",
                        issueCount > 0 ? "px-1.5" : "w-6 px-0",
                        iconTriggerTone,
                        h.props.open && "border-brand/60",
                      ),
                    ),
                })
                .children(
                  icon(h, issueCount > 0 ? AlertCircle : ShieldCheck, {
                    class: "size-3.5 shrink-0",
                  }),
                  issueCount > 0 && h.span.class("leading-none").children(String(issueCount)),
                )
            : popover
                .trigger({
                  element: h.button
                    .attrs({
                      type: "button",
                      "aria-label": t("composer.rules.label"),
                    })
                    .class(
                      cn(
                        "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full border-[0.5px] " +
                          "px-2 text-[11.5px] leading-[1.35] font-medium whitespace-nowrap tabular-nums " +
                          "transition-[background-color,border-color,color] duration-120",
                        triggerTone,
                        h.props.open && "border-brand/60",
                      ),
                    ),
                })
                .children(
                  h.props.triggerPlatform !== null
                    ? PlatformLogo(h, h.props.triggerPlatform, { class: "size-3 shrink-0" })
                    : h.span
                        .attr("aria-hidden", "true")
                        .class(cn("size-1.5 shrink-0 rounded-full", statusDotClass)),
                  h.span.class("leading-[1.35]").children(h.props.triggerText),
                  issueCount > 0 &&
                    h.span
                      .attr("aria-hidden", "true")
                      .class(cn("size-1.5 shrink-0 rounded-full", statusDotClass)),
                ),

          popover.mounted &&
            PopoverPortal(h, popover)?.children(
              PopoverPositioner(h, popover).children(
                PopoverPopup(h, popover, {
                  size: "filter",
                  class: "w-[292px] overflow-hidden rounded-[12px] p-0",
                }).children(
                  // Compact header with live summary
                  h.div
                    .class(
                      "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-3 py-2",
                    )
                    .children(
                      h.span
                        .class("text-[12px] font-medium text-ink-primary")
                        .children(h.props.heading),
                      h.span
                        .class(
                          cn(
                            "inline-flex items-center gap-1 text-[11px] font-medium tabular-nums",
                            summaryTone,
                          ),
                        )
                        .children(
                          issueCount === 0
                            ? t("composer.rules.allGood")
                            : t("composer.rules.issueCount", { count: issueCount }),
                        ),
                    ),

                  // Per-platform / per-site checklist
                  h.ul
                    .class(
                      "m-0 max-h-[260px] list-none divide-y divide-hairline overflow-y-auto p-0",
                    )
                    .children(
                      ...h.props.items.map((item) => {
                        let iconColor = "text-success-text";
                        let metricTone = "text-ink-secondary";
                        let detailTone = "text-ink-tertiary";
                        if (item.status === "error") {
                          iconColor = "text-danger-text";
                          metricTone = "text-danger-text";
                          detailTone = "text-danger-text";
                        } else if (item.status === "warning") {
                          iconColor = "text-warning-text";
                          metricTone = "text-warning-text";
                          detailTone = "text-warning-text";
                        }
                        return h.li
                          .key(`rule-row-${item.id}`)
                          .class("flex flex-col gap-0.5 px-3 py-2")
                          .children(
                            h.div.class("flex items-center justify-between gap-2").children(
                              h.div
                                .class("flex min-w-0 items-center gap-1.5")
                                .children(
                                  item.platform !== null &&
                                    PlatformLogo(h, item.platform, { class: "size-3.5 shrink-0" }),
                                  h.span
                                    .class("truncate text-[12px] font-medium text-ink-primary")
                                    .children(item.title),
                                ),
                              h.div.class("flex shrink-0 items-center gap-1.5").children(
                                item.metric !== undefined &&
                                  h.span
                                    .class(cn("text-[11px] font-medium tabular-nums", metricTone))
                                    .children(item.metric),
                                icon(h, item.status === "ok" ? Check : AlertCircle, {
                                  class: cn("size-3 shrink-0", iconColor),
                                }),
                              ),
                            ),
                            item.detail !== undefined &&
                              item.detail !== "" &&
                              h.p
                                .class(cn("m-0 text-[11px] leading-snug", detailTone))
                                .children(item.detail),
                          );
                      }),
                    ),
                ),
              ),
            ),
        ),
    });
  },
});
