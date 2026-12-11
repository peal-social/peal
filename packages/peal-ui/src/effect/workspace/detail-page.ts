import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ArrowUp } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiButton, uiTextarea } from "../primitives";

/**
 * A detail page (DESIGN.md, Detail pages; `detailPagePx`): the page is a size
 * container named `detail-page`, which the `detail-wide:` variant reads. Wider than `800px` the content column (at
 * most `620px`) and the properties column (`363px`) sit side by side, `43px`
 * apart and centred as a pair, `60px` below the location header. At `800px`
 * and narrower one column holds the properties, then the content. The
 * properties come first in the page's order, so the order a keyboard and a
 * screen reader follow matches the one column; wider, they take the second
 * column.
 */
export const uiDetailPage = <Msg, RP = never, RC = never>(
  h: Html.H<Msg>,
  options: {
    readonly properties: View.Input<Msg, RP>;
    readonly propertiesLabel: string;
    readonly content: View.Input<Msg, RC>;
  },
) =>
  h.div
    .attr("data-slot", "detail-page")
    .class("@container/detail-page flex min-h-full flex-col")
    .children(
      h.div
        .attr("data-slot", "detail-page-columns")
        .class(
          "grid w-full grid-cols-[minmax(0,var(--detail-content-width))] content-start justify-center gap-8 px-4 pt-6 pb-16 sm:px-6 detail-wide:grid-cols-[minmax(0,var(--detail-content-width))_var(--detail-properties-width)] detail-wide:gap-x-(--detail-column-gap) detail-wide:pt-(--detail-top)",
        )
        .children(
          h.aside
            .attrs({ "aria-label": options.propertiesLabel, "data-slot": "detail-properties" })
            .class("flex min-w-0 flex-col gap-6 detail-wide:col-start-2 detail-wide:row-start-1")
            .children(options.properties),
          h.div
            .attr("data-slot", "detail-content")
            .class("flex min-w-0 flex-col gap-8 detail-wide:col-start-1 detail-wide:row-start-1")
            .children(options.content),
        ),
    );

/** A content section's heading: `regular` at weight `600` on a `23px` line. */
export const detailSectionTitleClass = "text-regular leading-5.75 font-semibold text-foreground";

/**
 * A section of the content column, with no card around it: its heading
 * (`regular` at weight `600` on a `23px` line), an optional `mini`
 * description in `--ink-muted`, then its content `12px` below.
 */
export const uiDetailSection = <Msg, R = never, RA = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly slot?: string;
    /** Set after the heading on its line, `8px` after it (a tag). */
    readonly accessory?: View.Input<Msg, RA>;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.section
    .attr("data-slot", options.slot ?? "detail-section")
    .class("flex min-w-0 flex-col gap-3")
    .children(
      h.div
        .class("flex flex-col gap-1")
        .children(
          options.accessory === undefined
            ? h.h2.class(detailSectionTitleClass).children(options.title)
            : h.div
                .class("flex flex-wrap items-center gap-2")
                .children(
                  h.h2.class(detailSectionTitleClass).children(options.title),
                  options.accessory,
                ),
          options.description !== undefined &&
            h.p.class("text-ui-xs leading-copy text-ink-muted").children(options.description),
        ),
      ...children,
    );

/**
 * A section of the properties column: its heading `small` at weight `500` in
 * `--ink-muted`, padded `0 8px` on a `28px` line, then its rows, `4px`
 * apart. The first section goes without a heading: the column's own label
 * names it.
 */
export const uiPropertySection = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly title?: string },
  ...rows: readonly View.Input<Msg, R>[]
) =>
  h.section
    .attr("data-slot", "property-section")
    .class("flex min-w-0 flex-col gap-1")
    .children(
      options.title !== undefined &&
        h.h2
          .class("flex h-7 items-center px-2 text-ui font-medium text-ink-muted")
          .children(options.title),
      ...rows,
    );

const propertyRowBase =
  "inline-flex min-h-7 max-w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-ui font-medium text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-ink-tertiary";

/**
 * A property row that opens its editor or menu: a `28px` ghost row (padding
 * `0 8px`, `8px` radius), its `14px` icon in `--ink-tertiary`, `8px` before
 * the value (`small` at weight `500`). It takes the `--control-hover` tint
 * under the pointer and while its popover is open (`aria-expanded`), fading
 * over `150ms`; on coarse pointers it is `44px` tall.
 */
export const propertyButtonClass = cx(
  propertyRowBase,
  "cursor-pointer self-start transition-[background-color,color] duration-(--speed-control-fade) ease-control outline-none hover:bg-control-hover focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-brand-focus aria-expanded:bg-control-hover disabled:pointer-events-none disabled:opacity-50",
);

/** A property row that shows a value nobody edits here: the same row, with no hover. */
export const uiPropertyRow = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "property-row")
    .class(cx(propertyRowBase, "self-start"))
    .children(...children);

/** The value of a property row: it truncates, so a long value keeps its row. */
export const uiPropertyValue = <Msg>(h: Html.H<Msg>, text: string) =>
  h.span.class("min-w-0 truncate").children(text);

/**
 * The comment composer at the end of a detail page's comments: a card with
 * `12px` corners, a `1px` `--input` border and `--shadow-panel`, holding a
 * borderless textarea and, at its bottom end, a `28px` send icon button,
 * `brand` once there is text. ⌘Enter (Ctrl+Enter) sends from the textarea.
 */
export const uiCommentComposer = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly value: string;
    readonly label: string;
    readonly sendLabel: string;
    readonly busy?: boolean;
    readonly onUpdate: (value: string) => Msg;
    readonly onSubmit: Msg;
  },
) => {
  const empty = options.value.trim() === "";
  const disabled = empty || options.busy === true;

  return h.form
    .attr("data-slot", "comment-composer")
    .on("submit", () => options.onSubmit, { preventDefault: true })
    .class(
      "flex flex-col gap-2 rounded-xl border border-input bg-card px-4 pt-3 pb-2.5 shadow-panel transition-[border-color] duration-(--speed-control-fade) ease-control focus-within:border-input-hover",
    )
    .children(
      uiTextarea(h, {
        ariaLabel: options.label,
        onUpdate: options.onUpdate,
        placeholder: options.label,
        rows: 2,
        value: options.value,
        variant: "plain",
        className: "min-h-11 resize-none text-regular leading-[25.5px] font-[400]",
      })
        .attr("aria-keyshortcuts", "Meta+Enter Control+Enter")
        .on(
          "keydown",
          ({ composing, ctrl, key, meta }) =>
            key === "Enter" && (meta || ctrl) && !composing && !disabled
              ? options.onSubmit
              : undefined,
          { preventDefault: true },
        ),
      h.div.class("flex items-center justify-end").children(
        uiButton(h, {
          ariaLabel: options.sendLabel,
          disabled,
          size: "icon-sm",
          type: "submit",
          variant: empty ? "ghost" : "brand",
        }).children(icon(h, ArrowUp, "size-3.5")),
      ),
    );
};
