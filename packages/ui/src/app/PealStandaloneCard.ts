import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { pealCallout } from "./PealCallout.ts";
import { pealMarkSvg } from "./PealMarkSvg.ts";

interface PealStandaloneCardOptions<
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
> {
  readonly children?: C;
  readonly description?: string;
  readonly error?: string | null;
  /** Small print under the card. */
  readonly footer?: F;
  /** Unique on the page, for the SVG ids of the mark. */
  readonly markIdPrefix: string;
  readonly title: string;
}

/** A page with one thing to read or do, outside the dashboard: an invitation, consent, or an error. */
export const pealStandaloneCard = <
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealStandaloneCardOptions<M, C, F>,
) =>
  h.main
    .class(
      "flex min-h-dvh flex-col items-center justify-center gap-6 bg-white px-4 py-10 dark:bg-obsidian-950",
    )
    .children(
      h.div
        .class(
          "flex w-full max-w-md flex-col gap-8 rounded-3xl bg-gray-50 p-8 wrap-anywhere sm:p-12 dark:bg-obsidian-900",
        )
        .children(
          h.div
            .class("flex flex-col gap-4")
            .children(
              pealMarkSvg(h, { idPrefix: options.markIdPrefix, size: 48 }),
              h.h1
                .class("text-2xl text-balance text-gray-950 dark:text-white")
                .children(options.title),
              options.description !== undefined &&
                h.p
                  .class("text-base text-pretty text-gray-500 dark:text-obsidian-400")
                  .children(options.description),
            ),
          options.error !== undefined &&
            options.error !== null &&
            pealCallout(h, { title: options.error, tone: "danger" }),
          options.children !== undefined &&
            h.div.class("flex flex-col gap-6").children(options.children),
        ),
      options.footer !== undefined &&
        h.footer
          .class(
            "w-full max-w-md text-center text-xs leading-relaxed text-gray-500 dark:text-obsidian-400",
          )
          .children(options.footer),
    );
