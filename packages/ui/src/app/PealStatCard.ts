import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealStatCardOptions {
  readonly className?: string;
  readonly delta?: string;
  readonly footnote?: string;
  readonly key?: string;
  readonly label: string;
  readonly value: string;
}

/**
 * Calm KPI metric card modeled directly on shadcn/ui `dashboard-01` `SectionCards`:
 * subtle vertical wash, crisp tabular-nums value, quiet outline delta pill, and concise footnote.
 */
export const PealStatCard = <M>(h: Html.H<M>, options: PealStatCardOptions) => {
  const root = options.key === undefined ? h.div : h.div.key(options.key);

  return root
    .class(
      cx(
        "flex flex-col justify-between gap-3 rounded-xl border border-zinc-200/80 bg-gradient-to-t from-zinc-50/60 to-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:from-zinc-900/80 dark:to-zinc-900/40 dark:shadow-none",
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex items-start justify-between gap-2")
        .children(
          h.div
            .class("space-y-1")
            .children(
              h.p.class("text-xs text-zinc-500 dark:text-zinc-400").children(options.label),
              h.p
                .class(
                  "text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 tabular-nums",
                )
                .children(options.value),
            ),
          options.delta !== undefined &&
            h.span
              .class(
                "inline-flex h-5 items-center rounded-md border border-zinc-200 bg-white px-1.5 text-[11px] font-medium text-zinc-700 tabular-nums dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
              )
              .children(options.delta),
        ),
      options.footnote !== undefined &&
        h.p.class("truncate text-xs text-zinc-500 dark:text-zinc-400").children(options.footnote),
    );
};
