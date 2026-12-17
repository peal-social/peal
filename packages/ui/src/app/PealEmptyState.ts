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

/** Calm centered empty-state panel with layered wireframe card graphic and concise copy. */
export const PealEmptyState = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealEmptyStateOptions<M, A>,
) =>
  h.div
    .class(
      cx(
        "flex flex-col items-center justify-center rounded-xl border border-border bg-card px-6 py-16 text-center",
        options.className,
      ),
    )
    .children(
      // Minimalist stacked wireframe card silhouette
      h.div
        .attr("aria-hidden", "true")
        .class("relative mb-5 h-16 w-36 select-none")
        .children(
          h.div.class(
            "absolute inset-x-4 top-0 h-10 rounded-lg border border-border/60 bg-sidebar/60",
          ),
          h.div.class(
            "absolute inset-x-2 top-2 h-11 rounded-lg border border-border/80 bg-sidebar/80",
          ),
          h.div
            .class(
              "absolute inset-x-0 top-4 flex h-12 items-center gap-2.5 rounded-lg border border-border bg-card px-3 shadow-2xs",
            )
            .children(
              PealIcon(
                h,
                options.icon ?? pealIcons.fileText,
                "h-4 w-4 shrink-0 text-muted-foreground/80",
              ),
              h.div
                .class("flex-1 space-y-1.5")
                .children(
                  h.div.class("h-1.5 w-14 rounded-full bg-zinc-200 dark:bg-zinc-700"),
                  h.div.class("h-1.5 w-9 rounded-full bg-zinc-100 dark:bg-zinc-800"),
                ),
            ),
        ),
      h.h2
        .class("text-[15px] font-semibold tracking-[-0.01em] text-foreground")
        .children(options.title),
      h.p
        .class("mt-1.5 max-w-sm text-pretty text-[13px] leading-relaxed text-muted-foreground")
        .children(options.description),
      options.action !== undefined &&
        h.div
          .class("mt-5 flex flex-wrap items-center justify-center gap-2")
          .children(options.action),
    );
