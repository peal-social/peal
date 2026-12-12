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
      class: cn("h-[84px] w-[112px] text-ink-tertiary", options.class),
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
