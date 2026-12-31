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

/** Elevated container for a list with nothing in it: an icon, what is missing, and the way to fill it. */
export const pealEmptyState = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealEmptyStateOptions<M, A>,
) =>
  h.div
    .class(
      cx(
        "flex flex-col items-center justify-center rounded-lg bg-ui-bg-base px-6 py-12 text-center shadow-elevation-card-rest",
        options.className,
      ),
    )
    .children(
      h.div
        .class(
          "mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-ui-bg-subtle shadow-borders-base",
        )
        .children(pealIcon(h, options.icon, "h-5 w-5 text-ui-fg-subtle")),
      h.div.children(
        h.h2.class("txt-compact-small-plus text-ui-fg-base").children(options.title),
        options.description !== undefined &&
          h.p
            .class("mt-1 max-w-sm txt-small text-pretty text-ui-fg-muted")
            .children(options.description),
      ),
      options.action !== undefined &&
        h.div
          .class("mt-4 flex flex-wrap items-center justify-center gap-3")
          .children(options.action),
    );
