import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealEmptyStateOptions<M, A extends View.Children<M> = []> {
  readonly action?: A;
  readonly className?: string;
  readonly description: string;
  readonly title: string;
}

/** Centered empty-state panel with clear hierarchy and primary CTA slot. */
export const PealEmptyState = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealEmptyStateOptions<M, A>,
) =>
  h.div
    .class(
      cx(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 bg-neutral-50/70 px-6 py-12 text-center",
        options.className,
      ),
    )
    .children(
      h.h3.class("text-sm font-semibold text-neutral-950").children(options.title),
      h.p
        .class("mt-1 max-w-md text-xs leading-relaxed text-neutral-600")
        .children(options.description),
      options.action !== undefined &&
        h.div
          .class("mt-4 flex flex-wrap items-center justify-center gap-2")
          .children(options.action),
    );
