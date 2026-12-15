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

/** Light-mode bordered surface card with optional header and action slot. */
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
    .class(cx("rounded-xl border border-neutral-200 bg-white shadow-2xs", options.className))
    .children(
      hasHeader &&
        h.header
          .class(
            "flex flex-wrap items-start justify-between gap-3 border-b border-neutral-100 px-5 py-4",
          )
          .children(
            h.div
              .class("min-w-0 space-y-0.5")
              .children(
                options.title !== undefined &&
                  h.h2.class("text-sm font-semibold text-neutral-950").children(options.title),
                options.description !== undefined &&
                  h.p.class("text-xs text-neutral-600").children(options.description),
              ),
            options.action !== undefined &&
              h.div.class("flex shrink-0 items-center gap-2").children(options.action),
          ),
      h.div.class("p-5").children(options.children),
    );
};
