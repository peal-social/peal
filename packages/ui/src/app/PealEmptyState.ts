import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealEmptyStateOptions<M, A extends View.Children<M> = []> {
  readonly action?: A;
  readonly className?: string;
  readonly description: string;
  readonly title: string;
}

/** Calm centered empty-state panel matching effectcn's Empty component. */
export const PealEmptyState = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealEmptyStateOptions<M, A>,
) =>
  h.div
    .class(
      cx(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 bg-zinc-50/40 px-6 py-12 text-center dark:border-zinc-800 dark:bg-zinc-900/40",
        options.className,
      ),
    )
    .children(
      h.h3
        .class("text-[13px] font-medium text-zinc-950 dark:text-zinc-100")
        .children(options.title),
      h.p
        .class("mt-1 max-w-sm text-xs leading-relaxed text-zinc-500 dark:text-zinc-400")
        .children(options.description),
      options.action !== undefined &&
        h.div
          .class("mt-4 flex flex-wrap items-center justify-center gap-2")
          .children(options.action),
    );
