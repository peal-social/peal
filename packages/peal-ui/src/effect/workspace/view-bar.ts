import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";
import { viewTabClass, viewTabListClass } from "../primitives/toggle";

/**
 * Dense `43px` (`--workspace-view-bar-height`) secondary view/filter bar directly
 * under the `43px` location header (DESIGN.md, Header & view bars): at the start
 * the view tabs, a search field and the filter; at the end (`ml-auto`) the
 * display popover and the primary action. Padded `6px 8px`, so its first tab
 * sits `8px` from the panel's edge. Wider than `880px` the start group keeps
 * one line and its search field gives up width (`viewBarSearchClass`) before
 * the bar wraps; at `880px` and narrower the start group may wrap too. When the
 * end group wraps, it ends at the bar's right edge on its own line.
 */
export const uiViewBar = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly left?: View.Input<Msg, R>;
    readonly right?: View.Input<Msg, R>;
    readonly bordered?: boolean;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "view-bar")
    .class(
      cx(
        "@container/view-bar flex min-h-11 shrink-0 flex-wrap items-center gap-2 px-2 py-1.5 md:min-h-(--workspace-view-bar-height)",
        options.bordered !== false && "hairline-b",
        options.className,
      ),
    )
    .children(
      options.left !== undefined &&
        h.div
          .attr("data-slot", "view-bar-start")
          // Grows from nothing, so the bar breaks its line by this group's
          // narrowest width (the search field at its minimum), never by the
          // search field's full width.
          .class("flex flex-1 basis-0 flex-wrap items-center gap-1.5 sidebar:flex-nowrap")
          .children(options.left),
      options.right !== undefined &&
        h.div
          .attr("data-slot", "view-bar-end")
          .class("ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5")
          .children(options.right),
    );

/**
 * A view bar's creation action ("New post"), a `28px` `brand` text pill that
 * turns into a `28px` icon pill in a bar narrower than `624px`
 * (`viewBarPx.narrowBelow`, the `bar-narrow:` variant): `viewBarActionClass`
 * on the button, `viewBarActionLabelClass` on its label, which stays its
 * accessible name.
 */
export const viewBarActionClass =
  "h-7 rounded-full px-3 text-ui-xs bar-narrow:w-7 bar-narrow:justify-center bar-narrow:px-0";

export const viewBarActionLabelClass = "bar-narrow:sr-only";

/**
 * A view bar's search field (`uiSearchField`'s `className`): `96px` at least,
 * growing into the room the bar has up to `160px`, and up to `240px` while it
 * is focused or holds a query (`filled`).
 */
export const viewBarSearchClass = (filled: boolean): string =>
  cx(
    "w-24 grow transition-[max-width] duration-(--speed-control-fade) ease-control motion-reduce:transition-none",
    filled ? "max-w-60" : "max-w-40 focus-within:max-w-60",
  );

export interface ViewTab<Msg> {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
  /** Sent on a plain click instead of following the link; modified clicks open the link. */
  readonly onSelect?: Msg;
  readonly title?: string;
  /** A count after the label (`micro`, `--ink-muted`): what waits in the view. */
  readonly count?: number;
  readonly attrs?: Readonly<Record<string, string>>;
}

/**
 * A view switcher whose views are routes or filters: a `nav` of links, the
 * current one with `aria-current="page"`, drawn as view tabs (separate `28px`
 * pills `6px` apart). Panels that switch in place use the kit's tabs
 * (`uiTabs`) instead.
 */
export const uiViewTabs = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly ariaLabel: string;
    readonly tabs: readonly ViewTab<Msg>[];
    readonly className?: string;
  },
) =>
  h.nav
    .attrs({ "aria-label": options.ariaLabel, "data-slot": "view-tabs" })
    .class(cx(viewTabListClass, options.className))
    .children(
      ...options.tabs.map((tab) => {
        const link = h.a
          .key(tab.key)
          .attrs({
            ...tab.attrs,
            ...(tab.current ? { "aria-current": "page" } : {}),
            "data-slot": "view-tab",
            href: tab.href,
            ...(tab.title !== undefined ? { title: tab.title } : {}),
          })
          .class(viewTabClass);
        const onSelect = tab.onSelect;

        return (
          onSelect === undefined
            ? link
            : link.on(
                "click",
                ({ alt, button, ctrl, meta, shift }) =>
                  button !== 0 || alt || ctrl || meta || shift ? undefined : onSelect,
                { preventDefault: true },
              )
        ).children(
          tab.label,
          // A space, so the name reads "Comments 6", not "Comments6"; the
          // flex row draws none.
          tab.count !== undefined && " ",
          tab.count !== undefined &&
            h.span
              .attr("data-slot", "view-tab-count")
              .class("text-micro font-normal text-ink-muted tabular-nums")
              .children(String(tab.count)),
        );
      }),
    );
