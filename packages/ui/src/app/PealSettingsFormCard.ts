import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealSettingsFormCardOptions<
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
  H extends View.Children<M> = [],
  T extends View.Children<M> = [],
> {
  readonly aside?: H;
  readonly children: C;
  readonly className?: string;
  readonly danger?: boolean;
  readonly description?: string;
  readonly footerAction?: A;
  readonly footerHint?: string;
  readonly fullWidth?: boolean;
  readonly headerAction?: H;
  readonly key?: string;
  readonly title: string;
  readonly titleBadge?: T;
}

/**
 * Minimalist stacked settings card with focused form body and muted footer action strip.
 * Supports a calm rose-bordered `danger` variant and 2-column `aside` layout (logo/avatar cards).
 */
export const PealSettingsFormCard = <
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
  H extends View.Children<M> = [],
  T extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealSettingsFormCardOptions<M, C, A, H, T>,
) => {
  const isDanger = options.danger === true;
  const hasFooter =
    options.footerHint !== undefined ||
    (options.footerAction !== undefined && options.footerAction.length > 0);
  const hasBody = options.children.length > 0;
  const rightSlot = options.aside ?? options.headerAction;
  const root = options.key === undefined ? h.section : h.section.key(options.key);

  return root
    .class(
      cx(
        "overflow-hidden rounded-xl border bg-card",
        isDanger ? "border-red-200 dark:border-red-900/60" : "border-border",
        options.className,
      ),
    )
    .children(
      h.div
        .class("space-y-4 p-6")
        .children(
          h.div
            .class("flex flex-wrap items-start justify-between gap-4")
            .children(
              h.div
                .class("min-w-0 flex-1 space-y-1")
                .children(
                  h.div
                    .class("flex flex-wrap items-center gap-2")
                    .children(
                      h.h2
                        .class("text-[16px] font-semibold tracking-[-0.015em] text-foreground")
                        .children(options.title),
                      options.titleBadge !== undefined && options.titleBadge,
                    ),
                  options.description !== undefined &&
                    h.p
                      .class("text-[13.5px] leading-relaxed text-muted-foreground")
                      .children(options.description),
                ),
              rightSlot !== undefined &&
                h.div.class("flex shrink-0 items-center gap-2").children(rightSlot),
            ),
          hasBody &&
            h.div
              .class(options.fullWidth === true ? "w-full" : "max-w-md")
              .children(options.children),
        ),
      hasFooter &&
        h.footer
          .class(
            cx(
              "flex flex-wrap items-center justify-between gap-3 border-t px-6 py-3",
              isDanger
                ? "border-red-200 bg-red-50/70 dark:border-red-900/50 dark:bg-red-950/25"
                : "border-border bg-sidebar",
            ),
          )
          .children(
            h.p.class("text-xs text-muted-foreground").children(options.footerHint ?? ""),
            options.footerAction !== undefined &&
              h.div.class("flex shrink-0 items-center gap-2").children(options.footerAction),
          ),
    );
};
