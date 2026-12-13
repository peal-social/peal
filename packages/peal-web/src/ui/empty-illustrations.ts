import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

/**
 * Editorial minimalist empty-state illustrations in Peal's semantic token
 * palette (see `.agents/skills/create-illustration/SKILL.md`).
 */
export const EmptyPostsIllustration = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  h
    .el("svg")
    .attrs({
      class: cn("text-ink-tertiary h-[84px] w-[112px]", options.class),
      viewBox: "0 0 112 84",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(
      h.el("rect").attrs({
        x: "16",
        y: "14",
        width: "80",
        height: "56",
        rx: "10",
        fill: "var(--peal-surface-subtle)",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("rect").attrs({
        x: "26",
        y: "26",
        width: "24",
        height: "6",
        rx: "3",
        fill: "var(--peal-accent)",
        "fill-opacity": "0.75",
      }),
      h.el("rect").attrs({
        x: "26",
        y: "38",
        width: "56",
        height: "5",
        rx: "2.5",
        fill: "var(--peal-border-overlay)",
      }),
      h.el("rect").attrs({
        x: "26",
        y: "48",
        width: "40",
        height: "5",
        rx: "2.5",
        fill: "var(--peal-border-subtle)",
      }),
    );

export const EmptyChannelsIllustration = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  h
    .el("svg")
    .attrs({
      class: cn("text-ink-tertiary h-[84px] w-[112px]", options.class),
      viewBox: "0 0 112 84",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(
      h.el("rect").attrs({
        x: "16",
        y: "14",
        width: "80",
        height: "56",
        rx: "10",
        fill: "var(--peal-surface-subtle)",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("circle").attrs({
        cx: "38",
        cy: "42",
        r: "11",
        fill: "var(--peal-accent)",
        "fill-opacity": "0.75",
      }),
      h.el("circle").attrs({
        cx: "74",
        cy: "34",
        r: "8",
        fill: "var(--peal-border-overlay)",
      }),
      h.el("circle").attrs({
        cx: "74",
        cy: "54",
        r: "8",
        fill: "var(--peal-border-subtle)",
      }),
      h.el("path").attrs({
        d: "M49 39 L66 35 M49 45 L66 52",
        stroke: "var(--peal-border-control)",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
      }),
    );

export const EmptyInboxIllustration = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  h
    .el("svg")
    .attrs({
      class: cn("text-ink-tertiary h-[84px] w-[112px]", options.class),
      viewBox: "0 0 112 84",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(
      h.el("rect").attrs({
        x: "18",
        y: "16",
        width: "76",
        height: "52",
        rx: "10",
        fill: "var(--peal-surface-subtle)",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("path").attrs({
        d: "M18 45 H40 L46 53 H66 L72 45 H94",
        stroke: "var(--peal-border-control)",
        "stroke-width": "1.25",
        "stroke-linejoin": "round",
      }),
      h.el("circle").attrs({
        cx: "56",
        cy: "31",
        r: "6",
        fill: "var(--peal-accent)",
        "fill-opacity": "0.75",
      }),
    );

export const EmptyCalendarIllustration = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  h
    .el("svg")
    .attrs({
      class: cn("text-ink-tertiary h-[84px] w-[112px]", options.class),
      viewBox: "0 0 112 84",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(
      h.el("rect").attrs({
        x: "18",
        y: "18",
        width: "76",
        height: "52",
        rx: "10",
        fill: "var(--peal-surface-subtle)",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("path").attrs({
        d: "M18 32 H94",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("rect").attrs({
        x: "28",
        y: "40",
        width: "16",
        height: "10",
        rx: "3",
        fill: "var(--peal-accent)",
        "fill-opacity": "0.75",
      }),
      h.el("rect").attrs({
        x: "48",
        y: "40",
        width: "16",
        height: "10",
        rx: "3",
        fill: "var(--peal-border-overlay)",
      }),
      h.el("rect").attrs({
        x: "68",
        y: "54",
        width: "16",
        height: "10",
        rx: "3",
        fill: "var(--peal-border-subtle)",
      }),
    );

export const EmptyMediaIllustration = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  h
    .el("svg")
    .attrs({
      class: cn("text-ink-tertiary h-[84px] w-[112px]", options.class),
      viewBox: "0 0 112 84",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(
      h.el("rect").attrs({
        x: "16",
        y: "14",
        width: "80",
        height: "56",
        rx: "10",
        fill: "var(--peal-surface-subtle)",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("circle").attrs({
        cx: "37",
        cy: "32",
        r: "6",
        fill: "var(--peal-accent)",
        "fill-opacity": "0.75",
      }),
      h.el("path").attrs({
        d: "M24 60 L46 40 L60 52 L72 42 L88 60 H24 Z",
        fill: "var(--peal-border-overlay)",
      }),
    );

export const EmptyAnalyticsIllustration = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  h
    .el("svg")
    .attrs({
      class: cn("text-ink-tertiary h-[84px] w-[112px]", options.class),
      viewBox: "0 0 112 84",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(
      h.el("rect").attrs({
        x: "16",
        y: "14",
        width: "80",
        height: "56",
        rx: "10",
        fill: "var(--peal-surface-subtle)",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("rect").attrs({
        x: "30",
        y: "44",
        width: "10",
        height: "16",
        rx: "3",
        fill: "var(--peal-border-subtle)",
      }),
      h.el("rect").attrs({
        x: "46",
        y: "34",
        width: "10",
        height: "26",
        rx: "3",
        fill: "var(--peal-border-overlay)",
      }),
      h.el("rect").attrs({
        x: "62",
        y: "26",
        width: "10",
        height: "34",
        rx: "3",
        fill: "var(--peal-accent)",
        "fill-opacity": "0.75",
      }),
      h.el("rect").attrs({
        x: "78",
        y: "38",
        width: "10",
        height: "22",
        rx: "3",
        fill: "var(--peal-border-overlay)",
      }),
    );

export const EmptyAgentIllustration = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  h
    .el("svg")
    .attrs({
      class: cn("text-ink-tertiary h-[84px] w-[112px]", options.class),
      viewBox: "0 0 112 84",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(
      h.el("rect").attrs({
        x: "16",
        y: "14",
        width: "80",
        height: "56",
        rx: "10",
        fill: "var(--peal-surface-subtle)",
        stroke: "var(--peal-border-subtle)",
        "stroke-width": "1",
      }),
      h.el("path").attrs({
        d: "M56 26 L60 38 L72 42 L60 46 L56 58 L52 46 L40 42 L52 38 Z",
        fill: "var(--peal-accent)",
        "fill-opacity": "0.75",
      }),
    );
