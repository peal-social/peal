import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import type { PealIconNode } from "./PealIcon.ts";

export type PealEmptyStateAccent = "blue" | "lavender" | "yellow";

export interface PealEmptyStateOptions<M, A extends View.Children<M> = []> {
  readonly accent?: PealEmptyStateAccent;
  readonly action?: A;
  readonly className?: string;
  readonly description: string;
  readonly icon?: PealIconNode;
  readonly title: string;
}

const accentEdgeClass = (accent: PealEmptyStateAccent): string => {
  if (accent === "lavender") {
    return "text-peal-lavender-600 dark:text-peal-lavender-500";
  }
  if (accent === "yellow") {
    return "text-peal-yellow-600 dark:text-peal-yellow-500";
  }
  return "text-blue-500 dark:text-blue-400";
};

/** Open-stroke Hinged Wireframe Stack SVG with progressive depth opacity and calm Z-lift. */
const HingedWireframeStackSvg = <M>(h: Html.H<M>, accent: PealEmptyStateAccent) =>
  h.svg
    .class("h-24 w-[7.25rem] overflow-visible text-gray-900 select-none dark:text-white")
    .attrs({
      "aria-hidden": "true",
      viewBox: "0 0 116 96",
      xmlns: "http://www.w3.org/2000/svg",
    })
    .children(
      h.path.attrs({
        d: "M 16 68 L 52 50 Q 56 48 60 50 L 92 66 Q 95 68 92 70 L 56 88 Q 52 90 48 88 L 16 72 Q 13 70 16 68 Z",
        fill: "none",
        stroke: "currentColor",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-opacity": "0.14",
        "stroke-width": "1.25",
      }),
      h.path.class("peal-empty-lift-2").attrs({
        d: "M 16 61 L 52 43 Q 56 41 60 43 L 92 59 Q 95 61 92 63 L 56 81 Q 52 83 48 81 L 16 65 Q 13 63 16 61 Z",
        fill: "none",
        stroke: "currentColor",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-opacity": "0.24",
        "stroke-width": "1.25",
      }),
      h.path.class("peal-empty-lift-1").attrs({
        d: "M 16 54 L 52 36 Q 56 34 60 36 L 92 52 Q 95 54 92 56 L 56 74 Q 52 76 48 74 L 16 58 Q 13 56 16 54 Z",
        fill: "none",
        stroke: "currentColor",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-opacity": "0.38",
        "stroke-width": "1.25",
      }),
      h.path.class("peal-empty-lift-1").attrs({
        d: "M 16 47 L 52 29 Q 56 27 60 29 L 92 45 Q 95 47 92 49 L 56 67 Q 52 69 48 67 L 16 51 Q 13 49 16 47 Z",
        fill: "none",
        stroke: "currentColor",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-opacity": "0.62",
        "stroke-width": "1.25",
      }),
      h.g.class("peal-empty-lid").children(
        h.path.attrs({
          d: "M 16 45 L 38 12 Q 41 8 45 10 L 80 26 Q 83 28 80 32 L 56 61 Q 53 64 49 62 L 17 48 Q 14 47 16 45 Z",
          fill: "none",
          stroke: "currentColor",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-opacity": "0.94",
          "stroke-width": "1.25",
        }),
        h.path.class(accentEdgeClass(accent)).attrs({
          d: "M 41 11 L 79 28",
          fill: "none",
          stroke: "currentColor",
          "stroke-linecap": "round",
          "stroke-opacity": "0.95",
          "stroke-width": "1.5",
        }),
      ),
    );

/** Centered empty state surface featuring Peal's animated Hinged Wireframe Stack. */
export const PealEmptyState = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealEmptyStateOptions<M, A>,
) =>
  h.div
    .class(
      cx(
        "flex flex-col items-center justify-center rounded-2xl border border-gray-200/80 bg-gray-50/70 px-6 py-16 text-center lg:rounded-3xl dark:border-obsidian-700 dark:bg-obsidian-900/60",
        options.className,
      ),
    )
    .children(
      h.div
        .attr("aria-hidden", "true")
        .class("mb-4 flex items-center justify-center")
        .children(HingedWireframeStackSvg(h, options.accent ?? "blue")),
      h.h2.class("text-base font-medium text-gray-950 dark:text-white").children(options.title),
      h.p
        .class(
          "mt-1.5 max-w-sm text-pretty text-sm leading-relaxed text-gray-500 dark:text-obsidian-400",
        )
        .children(options.description),
      options.action !== undefined &&
        h.div
          .class("mt-6 flex flex-wrap items-center justify-center gap-2")
          .children(options.action),
    );
