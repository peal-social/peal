import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import type { PealEmptyStateAccent, PealEmptyStateVariant } from "./PealEmptyIllustrations.ts";
import { PealEmptyIllustrationSvg } from "./PealEmptyIllustrations.ts";
import type { PealIconNode } from "./PealIcon.ts";

export type { PealEmptyStateAccent, PealEmptyStateVariant };

export interface PealEmptyStateOptions<M, A extends View.Children<M> = []> {
  readonly accent?: PealEmptyStateAccent;
  readonly action?: A;
  readonly className?: string;
  readonly description: string;
  readonly icon?: PealIconNode;
  readonly title: string;
  readonly variant?: PealEmptyStateVariant;
}

/** Centered empty state surface featuring a page-specific animated Hinged Wireframe SVG. */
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
        .children(PealEmptyIllustrationSvg(h, options.variant ?? "posts", options.accent)),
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
