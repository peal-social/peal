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
  readonly subtle?: boolean;
  readonly title?: string;
}

/** Rounded surface card with crisp hairline border and clean vertical rhythm. */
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
        "rounded-2xl border border-gray-200 dark:border-obsidian-700",
        options.subtle === true
          ? "bg-gray-50 dark:bg-obsidian-900"
          : "bg-white dark:bg-obsidian-900",
        options.className,
      ),
    )
    .children(
      hasHeader &&
        h.header
          .class("flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-6 pt-6 pb-1")
          .children(
            h.div
              .class("min-w-0 flex-1 basis-48 space-y-1")
              .children(
                options.title !== undefined &&
                  h.h2
                    .class("text-[15px] font-medium text-balance text-gray-950 dark:text-white")
                    .children(options.title),
                options.description !== undefined &&
                  h.p
                    .class("text-xs leading-snug text-gray-500 dark:text-obsidian-400")
                    .children(options.description),
              ),
            options.action !== undefined &&
              h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(options.action),
          ),
      h.div.class(hasHeader ? "px-6 pt-4 pb-6" : "p-6").children(options.children),
    );
};
