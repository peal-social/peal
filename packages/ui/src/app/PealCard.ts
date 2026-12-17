import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealCardOptions<
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
> {
  readonly action?: A;
  readonly children: C;
  readonly className?: string;
  readonly description?: string;
  readonly key?: string;
  readonly title?: string;
}

/** Calm minimalist card inspired by effectcn & shadcn/ui with subtle border and clean spacing. */
export const PealCard = <M, C extends View.Children<M> = [], A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealCardOptions<M, C, A>,
) => {
  const hasHeader =
    options.title !== undefined ||
    options.description !== undefined ||
    (options.action !== undefined && options.action.length > 0);
  const root = options.key === undefined ? h.section : h.section.key(options.key);

  return root
    .class(
      cx(
        "rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900/55 dark:shadow-none",
        options.className,
      ),
    )
    .children(
      hasHeader &&
        h.header
          .class("flex items-start justify-between gap-3 px-5 pt-5 pb-1")
          .children(
            h.div
              .class("min-w-0 flex-1 space-y-0.5")
              .children(
                options.title !== undefined &&
                  h.h2
                    .class(
                      "truncate text-[14px] font-medium tracking-[-0.01em] text-zinc-950 dark:text-zinc-50",
                    )
                    .children(options.title),
                options.description !== undefined &&
                  h.p
                    .class("truncate text-xs text-zinc-500 dark:text-zinc-400")
                    .children(options.description),
              ),
            options.action !== undefined &&
              h.div.class("flex shrink-0 items-center gap-1.5").children(options.action),
          ),
      h.div.class(hasHeader ? "px-5 pt-3 pb-5" : "p-5").children(options.children),
    );
};
