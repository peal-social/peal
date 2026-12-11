import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "peal-ui/effect/cx";
import { uiButton, uiInput, uiSearchField } from "peal-ui/effect/primitives";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";

// The staff console's page body (DESIGN.md, Staff console; `staffConsolePx`).

/**
 * A staff page: when given `viewBarEnd`, a view bar at the top of the panel
 * (sticky, so "Try again" stays at hand) holding it at its end; then the
 * settings column, `640px` wide and centred, `24px` below the bar or the
 * header (`40px` from `sm`), its blocks `16px` apart.
 */
export const staffPage = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly viewBarEnd?: View.Input<Msg, R> },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "staff-page")
    .class("flex w-full flex-col")
    .children(
      options.viewBarEnd !== undefined &&
        uiViewBar(h, { className: "sticky top-0 z-10 bg-card", right: options.viewBarEnd }),
      h.div.class("w-full px-4 py-6 sm:px-6 sm:py-10").children(
        h.div
          .attr("data-slot", "staff-column")
          .class("mx-auto flex w-full max-w-160 flex-col gap-4")
          .children(...children),
      ),
    );

/**
 * A field's visible label above it: `mini` at weight `500` in `--ink-muted`.
 * It names the field (`for`), so the field takes no `aria-label` and no
 * placeholder repeating it.
 */
export const staffLabel = <Msg>(h: Html.H<Msg>, htmlFor: string, text: string) =>
  h.label.attr("for", htmlFor).class("text-ui-xs font-medium text-ink-muted").children(text);

/**
 * A search page's toolbar row: no card. The label (`staffLabel`) `6px` above
 * the `28px` search field, which takes the row, and `8px` after it the `28px`
 * secondary "Search" pill. The form is the page's one search landmark.
 */
export const staffSearchForm = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly placeholder?: string;
    readonly value: string;
    readonly onUpdate: (value: string) => Msg;
    readonly onSubmit: Msg;
    readonly submitLabel: string;
  },
) =>
  h.form
    .attrs({ "data-slot": "staff-search", role: "search" })
    .on("submit", () => options.onSubmit, { preventDefault: true })
    .class("flex flex-col gap-1.5")
    .children(
      staffLabel(h, options.id, options.label),
      h.div.class("flex min-w-0 items-center gap-2").children(
        uiSearchField(h, {
          className: "flex-1",
          id: options.id,
          onUpdate: options.onUpdate,
          ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
          value: options.value,
        }),
        uiButton(h, { size: "sm", type: "submit", variant: "secondary" }).children(
          options.submitLabel,
        ),
      ),
    );

/**
 * A filter that applies as it is typed (the audit log's): its label above a
 * `28px` search field. Two or more sit side by side from `sm`, `12px` apart
 * (`staffFieldRow`).
 */
export const staffFilterField = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly placeholder?: string;
    readonly value: string;
    readonly onUpdate: (value: string) => Msg;
  },
) =>
  h.div.class("flex min-w-0 flex-col gap-1.5").children(
    staffLabel(h, options.id, options.label),
    uiSearchField(h, {
      id: options.id,
      onUpdate: options.onUpdate,
      ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
      value: options.value,
    }),
  );

/**
 * A field an action needs (a staff reason, a refund ID): its label above a
 * `32px` text input. The label names the field for assistive tech too.
 */
export const staffTextField = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly placeholder?: string;
    readonly required?: boolean;
    readonly type?: string;
    readonly value: string;
    readonly onUpdate: (value: string) => Msg;
    readonly className?: string;
  },
) =>
  h.div.class(cx("flex min-w-0 flex-col gap-1.5", options.className)).children(
    staffLabel(h, options.id, options.label),
    uiInput(h, {
      id: options.id,
      onUpdate: options.onUpdate,
      ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
      ...(options.required === true ? { required: true } : {}),
      type: options.type ?? "text",
      value: options.value,
    }),
  );

/** Fields side by side from `sm` (`12px` apart), one per line below it. */
export const staffFieldRow = <Msg, R = never>(
  h: Html.H<Msg>,
  columns: 2 | 3,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .class(cx("grid grid-cols-1 gap-3", columns === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"))
    .children(...children);

/** A hint under a form: `mini` in `--muted-foreground`. */
export const staffHint = <Msg>(h: Html.H<Msg>, text: string) =>
  h.p.class("text-ui-xs leading-copy text-muted-foreground").children(text);

/**
 * A list of results (`role="list"`: its rows hold buttons). On the page it is
 * a settings card (`10px` corners, `--card`, `--shadow-settings-card`) whose
 * rows are divided by a hairline inset `16px`; in a card (`inCard`) it reaches
 * the card's edges, the same rows and dividers.
 */
export const staffRows = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly ariaLabel: string; readonly inCard?: boolean },
  ...rows: readonly View.Input<Msg, R>[]
) =>
  h.ul
    .attrs({ "aria-label": options.ariaLabel, "data-slot": "staff-rows", role: "list" })
    .class(
      cx(
        "flex flex-col divide-row-inset",
        options.inCard === true
          ? "-mx-4"
          : "overflow-hidden rounded-card bg-card shadow-settings-card",
      ),
    )
    .children(...rows);

/**
 * A row title's `id`: each of the row's actions points to it
 * (`aria-describedby`), so assistive tech tells "Ban" on one row from "Ban"
 * on the next. It is `prefix` and the row's key, with anything but letters, digits, `_` and `-`
 * turned into `-`.
 */
export const staffRowTitleId = (prefix: string, key: string): string =>
  `${prefix}-${key.replaceAll(/[^A-Za-z0-9_-]/gu, "-")}`;

/**
 * A result row: at least `44px` tall (`50px` with a sub-line), padding
 * `6px 12px 6px 16px`, its title (`small` at weight `500`; an identifier,
 * `titleIsId`, in Geist Mono at `450`) over the sub-line (`mini` at weight
 * `450` in `--ink-muted`), both truncating; at the end, `8px` after them, the
 * row's status pills and actions, `6px` apart. Once the title would have less
 * than `192px` (`basis-48`), the actions wrap under it, at the end, `6px`
 * below.
 */
export const staffRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly title: View.Input<Msg, R>;
    /** The title's `id` (`staffRowTitleId`), which the row's actions point to. */
    readonly titleId?: string;
    /** Sets the title in Geist Mono at weight `450`, as it is an identifier. */
    readonly titleIsId?: boolean;
    readonly sub?: View.Input<Msg, R>;
    /** Sets the sub-line in Geist Mono, as it is an identifier. */
    readonly subIsId?: boolean;
    readonly trailing?: View.Input<Msg, R>;
  },
) =>
  h.li
    .key(options.key)
    .attr("data-slot", "staff-row")
    .class(
      cx(
        "flex flex-wrap items-center gap-x-2 gap-y-1.5 py-1.5 pr-3 pl-4",
        options.sub === undefined ? "min-h-11" : "min-h-12.5",
      ),
    )
    .children(
      h.div
        .class("flex min-w-0 flex-1 basis-48 flex-col gap-0.5")
        .children(
          (options.titleId === undefined ? h.span : h.span.attr("id", options.titleId))
            .class(
              cx(
                "truncate text-ui text-foreground",
                options.titleIsId === true ? "font-mono font-normal" : "font-medium",
              ),
            )
            .children(options.title),
          options.sub !== undefined &&
            h.span
              .class(
                cx(
                  "truncate text-ui-xs font-normal text-ink-muted tabular-nums",
                  options.subIsId === true && "font-mono",
                ),
              )
              .children(options.sub),
        ),
      options.trailing !== undefined &&
        h.div
          .class("ml-auto flex flex-wrap items-center justify-end gap-1.5")
          .children(options.trailing),
    );

/**
 * A figure in a card: its label (`mini` at weight `500` in `--ink-muted`)
 * over the value, `small`, `4px` under it; in Geist Mono when it is an
 * identifier (`id`: a release, an ID), otherwise Geist Sans with
 * `tabular-nums`. A card's headline counts use `uiWidgetMetric` (`title2`).
 */
export const staffFigure = <Msg>(
  h: Html.H<Msg>,
  options: { readonly label: string; readonly value: string; readonly id?: boolean },
) =>
  h.div
    .attr("data-slot", "staff-figure")
    .class("flex min-w-0 flex-col gap-1")
    .children(
      h.span.class("text-ui-xs font-medium text-ink-muted").children(options.label),
      h.span
        .class(
          cx(
            "truncate text-ui text-foreground",
            options.id === true ? "font-mono" : "tabular-nums",
          ),
        )
        .children(options.value),
    );

/**
 * A card's status pills, `6px` apart, in the card's `controls`: at the end of
 * its title's line from a `480px` card, on a line of their own under the
 * title below it (wrapping), so a narrow card's title keeps its line.
 */
export const staffCardStatus = <Msg, R = never>(
  h: Html.H<Msg>,
  ...pills: readonly View.Input<Msg, R>[]
) => h.div.class("flex min-w-0 flex-wrap items-center gap-1.5").children(...pills);
