import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { pealIcon, pealIcons } from "./PealIcon.ts";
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
      "flex min-h-dvh flex-col items-center justify-center gap-6 bg-ui-bg-subtle px-4 py-10 text-ui-fg-base",
    )
    .children(
      h.div
        .class(
          "flex w-full max-w-[420px] flex-col gap-6 rounded-lg bg-ui-bg-base p-6 shadow-elevation-card-rest wrap-anywhere sm:p-8",
        )
        .children(
          h.div
            .class("flex flex-col gap-3")
            .children(
              h.div
                .class(
                  "inline-flex h-12 w-12 items-center justify-center rounded-xl bg-ui-button-neutral shadow-buttons-neutral",
                )
                .children(pealMarkSvg(h, { idPrefix: options.markIdPrefix, size: 28 })),
              h.h1.class("h1-core text-balance text-ui-fg-base").children(options.title),
              options.description !== undefined &&
                h.p.class("txt-small text-pretty text-ui-fg-subtle").children(options.description),
            ),
          options.error !== undefined &&
            options.error !== null &&
            h.div
              .attr("role", "alert")
              .class(
                "flex items-start gap-2.5 rounded-lg border border-ui-tag-red-border bg-ui-bg-subtle p-3 txt-small text-ui-fg-error",
              )
              .children(
                pealIcon(h, pealIcons.circleAlert, "mt-0.5 size-4 shrink-0 text-ui-fg-error"),
                h.p.class("min-w-0 font-medium text-pretty").children(options.error),
              ),
          options.children !== undefined &&
            h.div.class("flex flex-col gap-5").children(options.children),
        ),
      options.footer !== undefined &&
        h.footer
          .class("w-full max-w-[420px] text-center txt-compact-xsmall text-ui-fg-muted")
          .children(options.footer),
    );
