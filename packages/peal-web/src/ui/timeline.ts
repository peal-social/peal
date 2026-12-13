import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

interface ClassOption {
  readonly class?: string | undefined;
}

const indicatorTones = {
  neutral: "border-control bg-canvas text-ink-tertiary",
  brand: "border-brand bg-brand-soft text-brand-soft-foreground",
  success: "border-success bg-success-soft text-success-text",
  warning: "border-warning bg-warning-soft text-warning-text",
  danger: "border-danger bg-danger-soft text-danger-text",
} as const;

export type TimelineTone = keyof typeof indicatorTones;

export const Timeline = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.ol.class(cn("m-0 flex list-none flex-col p-0", options.class));

export const TimelineItem = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.li.class(cn("group/timeline relative flex gap-3 pb-5 last:pb-0", options.class));

export const TimelineRail = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & {
    readonly tone?: TimelineTone | undefined;
    readonly indicator?: View.Content<Msg> | undefined;
  } = {},
) =>
  h.div.class("relative flex shrink-0 flex-col items-center").children(
    h.span
      .attr("aria-hidden", "true")
      .class(
        cn(
          "relative z-10 mt-0.5 inline-flex size-5 items-center justify-center rounded-full border " +
            "[&_svg]:size-3",
          indicatorTones[options.tone ?? "neutral"],
          options.class,
        ),
      )
      .children(options.indicator ?? h.span.class("size-1.5 rounded-full bg-current")),
    h.span
      .attr("aria-hidden", "true")
      .class("mt-1 w-[0.5px] flex-1 bg-hairline group-last/timeline:hidden"),
  );

export const TimelineContent = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5", options.class));

export const TimelineHeader = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("flex flex-wrap items-baseline justify-between gap-2", options.class));

export const TimelineTitle = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.span.class(cn("text-[13px] leading-snug font-medium text-ink-primary", options.class));

export const TimelineTime = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.time.class(cn("text-[11px] tabular-nums text-ink-tertiary", options.class));

export const TimelineDescription = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.p.class(cn("m-0 text-xs leading-relaxed text-ink-secondary", options.class));
