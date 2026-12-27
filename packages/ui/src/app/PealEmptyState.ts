import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import type { PealIconNode } from "./PealIcon.ts";
import { pealIcon } from "./PealIcon.ts";

export interface PealEmptyStateOptions<M, A extends View.Children<M> = []> {
  readonly action?: A;
  readonly className?: string;
  readonly description?: string;
  readonly icon: PealIconNode;
  readonly title: string;
}

/** Bordered box for a list with nothing in it: an icon, what is missing, and the way to fill it. */
export const pealEmptyState = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealEmptyStateOptions<M, A>,
) =>
  h.div
    .class(
      cx(
        "flex flex-col items-center justify-center gap-3 rounded-xl border border-gray-200 p-12 text-center dark:border-obsidian-700",
        options.className,
      ),
    )
    .children(
      pealIcon(h, options.icon, "h-6 w-6 text-gray-500 dark:text-obsidian-400"),
      h.div.children(
        h.h2.class("text-base text-gray-950 dark:text-white").children(options.title),
        options.description !== undefined &&
          h.p
            .class("max-w-md text-sm text-pretty text-gray-500 dark:text-obsidian-400")
            .children(options.description),
      ),
      options.action !== undefined &&
        h.div
          .class("mt-4 flex flex-wrap items-center justify-center gap-4")
          .children(options.action),
    );
