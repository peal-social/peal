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

/** Rounded surface container with Medusa card elevation and clean vertical rhythm. */
export const pealCard = <M, C extends View.Children<M> = [], A extends View.Children<M> = []>(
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
        "w-full overflow-hidden rounded-lg bg-ui-bg-base shadow-elevation-card-rest",
        hasHeader && "divide-y divide-ui-border-base",
        options.className,
      ),
    )
    .children(
      hasHeader &&
        h.header
          .class("flex flex-wrap items-center justify-between gap-3 px-6 py-4")
          .children(
            h.div
              .class("min-w-0 flex-1 basis-48")
              .children(
                options.title !== undefined &&
                  h.h2.class("h2-core text-balance text-ui-fg-base").children(options.title),
                options.description !== undefined &&
                  h.p.class("mt-0.5 txt-small text-ui-fg-subtle").children(options.description),
              ),
            options.action !== undefined &&
              h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(options.action),
          ),
      h.div.class("px-6 py-4").children(options.children),
    );
};
