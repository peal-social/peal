import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import type { PealIconNode } from "./PealIcon.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

export interface PealEmptyStateOptions<M, A extends View.Children<M> = []> {
  readonly action?: A;
  readonly className?: string;
  readonly description: string;
  readonly icon?: PealIconNode;
  readonly title: string;
}

/** Centered empty state surface with generous padding and clean hierarchy. */
export const PealEmptyState = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealEmptyStateOptions<M, A>,
) =>
  h.div
    .class(
      cx(
        "flex flex-col items-center justify-center rounded-2xl border border-gray-200/80 bg-gray-50 px-6 py-20 text-center lg:rounded-3xl dark:border-obsidian-700 dark:bg-obsidian-900",
        options.className,
      ),
    )
    .children(
      h.div
        .attr("aria-hidden", "true")
        .class(
          "mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-gray-200/80 bg-white text-gray-400 shadow-xs dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-400",
        )
        .children(PealIcon(h, options.icon ?? pealIcons.fileText, "h-5 w-5")),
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
