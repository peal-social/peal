import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

/**
 * A catalogue page (DESIGN.md, Catalogue pages; `catalogPagePx`), such as
 * Connect a channel: the page is a size container named `catalog-page`,
 * which the `catalog-two:` and `catalog-three:` variants read. One column,
 * at most `640px` (`--catalog-column-width`), centred, `64px` under the
 * location header from `sm` up (`--catalog-top`; `24px` below), `16px` from
 * the panel's sides (`24px` from `sm` up). The title, an `h2` in `title2`
 * at weight `500` on a `32px` line, its description (`small` at weight `450`
 * on a `22px` line, `--ink-muted`) `4px` under it, the search field
 * `31px` below that, then the sections, the first `48px` under the search,
 * each next one `64px` under the last card of the one before.
 *
 * Under the search, a polite live region (`role="status"`) is always there
 * and holds `status` when it is given: a search that matches nothing puts
 * its empty state there, so it is said once when it appears, not on every
 * keystroke that keeps it.
 */
export const uiCatalogPage = <Msg, RS = never, RC = never, RT = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description: string;
    /** The search field (`uiSearchField` at size `catalog`). */
    readonly search: View.Input<Msg, RS>;
    /** What the live region under the search says, such as a search's miss. */
    readonly status?: View.Input<Msg, RT>;
  },
  ...content: readonly View.Input<Msg, RC>[]
) =>
  h.div
    .attr("data-slot", "catalog-page")
    .class("@container/catalog-page flex min-h-full flex-col")
    .children(
      h.div
        .class("flex w-full justify-center px-4 pt-6 pb-16 sm:px-6 sm:pt-(--catalog-top)")
        .children(
          h.div
            .attr("data-slot", "catalog-page-column")
            .class("flex w-full max-w-(--catalog-column-width) min-w-0 flex-col")
            .children(
              h.header
                .attr("data-slot", "catalog-page-header")
                .class("flex min-w-0 flex-col gap-1")
                .children(
                  h.h2
                    .class("text-title2 leading-8 font-medium wrap-break-word text-foreground")
                    .children(options.title),
                  h.p
                    .class("text-ui leading-5.5 font-normal text-ink-muted")
                    .children(options.description),
                ),
              h.div
                .attr("data-slot", "catalog-page-search")
                .class("mt-7.75")
                .children(options.search),
              h.div
                .attrs({ "data-slot": "catalog-page-status", role: "status" })
                .children(options.status),
              h.div
                .attr("data-slot", "catalog-page-sections")
                .class("mt-12 flex min-w-0 flex-col gap-16")
                .children(...content),
            ),
        ),
    );

/**
 * A section of a catalogue: its label, an `h3` in `mini` at weight `500`,
 * uppercase, in `--ink-muted`, `15px` above its grid of cards. The grid has
 * three columns `16px` apart, two once the page is `640px` wide or narrower
 * and one at `400px` (`catalog-two:`, `catalog-three:`). The section is
 * named by its label; the grid is a list.
 */
export const uiCatalogSection = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly id: string; readonly title: string },
  ...cards: readonly View.Input<Msg, R>[]
) =>
  h.section
    .key(options.id)
    .attrs({ "aria-labelledby": options.id, "data-slot": "catalog-section" })
    .class("flex min-w-0 flex-col gap-3.75")
    .children(
      h.h3
        .attr("id", options.id)
        .class("text-ui-xs font-medium text-ink-muted uppercase")
        .children(options.title),
      h.ul
        .attrs({ "data-slot": "catalog-grid", role: "list" })
        .class("grid grid-cols-1 gap-4 catalog-two:grid-cols-2 catalog-three:grid-cols-3")
        .children(...cards),
    );

/**
 * A catalogue's card: the whole card is one link, named by `ariaLabel`
 * ("Connect Mastodon") and described by its description. `10px` corners,
 * padded `16px`, the settings card's fill and shadow (`--shadow-settings-card`:
 * the panel shadow, and a `--hairline` ring in dark), at least `156px` tall.
 * Inside, a `36px` tile (`8px` corners, a `1px` `--hairline` border) holding
 * the `20px` icon, the name `8px` after it (`small` at weight `500`), and
 * `12px` below them the description, `mini` at weight `450` on a `15px` line
 * in `--ink-muted`, cut after four lines. Under the pointer the row
 * highlight's fill (`--workspace-row-fill`), there at once and fading out
 * over `150ms` (at once under reduced motion); focused, the app's `1px`
 * `--brand-focus` outline.
 */
export const uiCatalogCard = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly href: string;
    readonly ariaLabel: string;
    readonly name: string;
    readonly description: string;
    /** The icon, `20px` (the tile centres it). */
    readonly icon: View.Input<Msg, R>;
  },
) => {
  const descriptionId = `catalog-card-${options.key}-description`;

  return h.li
    .key(options.key)
    .class("flex min-w-0")
    .children(
      h.a
        .attrs({
          "aria-describedby": descriptionId,
          "aria-label": options.ariaLabel,
          "data-slot": "catalog-card",
          href: options.href,
        })
        .class(
          "flex min-h-39 w-full min-w-0 flex-col rounded-card bg-card p-4 text-foreground shadow-settings-card transition-colors duration-(--speed-highlight-out) ease-control hover:bg-(--workspace-row-fill) hover:duration-(--speed-highlight-in) motion-reduce:transition-none",
        )
        .children(
          h.span
            .class("flex min-w-0 items-center gap-2")
            .children(
              h.span
                .attrs({ "aria-hidden": "true", "data-slot": "catalog-card-tile" })
                .class(
                  "flex size-9 shrink-0 items-center justify-center rounded-lg border border-hairline",
                )
                .children(options.icon),
              h.span
                .class("min-w-0 text-ui font-medium wrap-break-word text-foreground")
                .children(options.name),
            ),
          h.span
            .attrs({ "data-slot": "catalog-card-description", id: descriptionId })
            .class("mt-3 line-clamp-4 text-ui-xs leading-3.75 font-normal text-ink-muted")
            .children(options.description),
        ),
    );
};

/** A label and its value in a catalogue entry's meta row. */
export interface CatalogMeta {
  readonly label: string;
  readonly value: string;
}

/**
 * A catalogue entry's page (DESIGN.md, Catalogue pages), such as a
 * platform's Connect page: the catalogue's column, `76px` under the
 * location header from `sm` up (`--catalog-item-top`). The header: a `48px`
 * tile (`8px` corners, a `1px` `--hairline` border) holding the `28px` icon,
 * and `16px` after it the name, an `h2` in `large` at weight `500`, over
 * the description (`regular` at weight `450` on a `23px` line in
 * `--ink-muted`). `41px` below, the meta row, inset `17px`: label and value
 * pairs `32px` apart (the label `mini` at weight `500` in `--ink-muted` on an
 * `18px` line, the value `small` at weight `500` on a `19.5px` line), and
 * at its end the primary action, if the page has one outside its form.
 * Alerts and the form follow `32px` below.
 */
export const uiCatalogItemPage = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly name: string;
    readonly description: string;
    /** The icon, `28px` (the tile centres it). */
    readonly icon: View.Input<Msg, R>;
    readonly meta: readonly CatalogMeta[];
    /** The primary action, at the meta row's end: a `32px` brand button. */
    readonly action?: View.Input<Msg, R>;
  },
  ...body: readonly View.Input<Msg, R>[]
) =>
  uiCatalogItemColumn<Msg, R>(
    h,
    h.header
      .attr("data-slot", "catalog-item-header")
      .class("flex min-w-0 items-center gap-4")
      .children(
        h.span
          .attrs({ "aria-hidden": "true", "data-slot": "catalog-item-tile" })
          .class(
            "flex size-12 shrink-0 items-center justify-center rounded-lg border border-hairline",
          )
          .children(options.icon),
        h.div
          .class("flex min-w-0 flex-col")
          .children(
            h.h2
              .class("text-large font-medium wrap-break-word text-foreground")
              .children(options.name),
            h.p
              .class("text-ui-lg leading-5.75 font-normal text-ink-muted")
              .children(options.description),
          ),
      ),
    h.div
      .attr("data-slot", "catalog-item-meta")
      .class("mt-10.25 flex flex-wrap items-center justify-between gap-4 px-4.25")
      .children(
        h.dl
          .class("flex min-w-0 flex-wrap gap-x-8 gap-y-2")
          .children(
            ...options.meta.map((entry) =>
              h.div
                .key(entry.label)
                .class("flex min-w-0 flex-col")
                .children(
                  h.dt
                    .class("text-ui-xs leading-4.5 font-medium text-ink-muted")
                    .children(entry.label),
                  h.dd
                    .class("text-ui leading-[19.5px] font-medium text-foreground")
                    .children(entry.value),
                ),
            ),
          ),
        options.action !== undefined &&
          h.div.attr("data-slot", "catalog-item-action").class("shrink-0").children(options.action),
      ),
    body.length > 0 &&
      h.div
        .attr("data-slot", "catalog-item-body")
        .class("mt-8 flex min-w-0 flex-col gap-3")
        .children(...body),
  );

/**
 * The column of a catalogue entry's page, for what shows when there is no
 * entry to head it (an unknown one's alert).
 */
export const uiCatalogItemColumn = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "catalog-item-page")
    .class("flex w-full justify-center px-4 pt-6 pb-16 sm:px-6 sm:pt-(--catalog-item-top)")
    .children(
      h.div
        .attr("data-slot", "catalog-item-column")
        .class("flex w-full max-w-(--catalog-column-width) min-w-0 flex-col")
        .children(...children),
    );
