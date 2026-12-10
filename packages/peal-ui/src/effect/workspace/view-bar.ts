import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";
import { viewTabClass, viewTabListClass } from "../primitives/toggle";

/**
 * Dense single-line `43px` (`--workspace-view-bar-height`) secondary view/filter bar
 * directly under the `43px` location header: left view tabs / inline filters, right
 * layout switcher / CTAs. Padded `0 8px`, so its first tab sits `8px` from the panel's edge.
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
    .attrs({ "data-hide-scrollbar": "", "data-slot": "view-bar" })
    .class(
      cx(
        "flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 px-2 py-1.5 md:h-(--workspace-view-bar-height) md:min-h-(--workspace-view-bar-height) md:flex-nowrap md:overflow-x-auto md:py-0",
        options.bordered !== false && "hairline-b",
        options.className,
      ),
    )
    .children(
      options.left !== undefined &&
        h.div
          .class("flex min-w-0 flex-wrap items-center gap-1.5 md:shrink-0 md:flex-nowrap")
          .children(options.left),
      options.right !== undefined &&
        h.div
          .class("flex shrink-0 flex-wrap items-center gap-1.5 md:flex-nowrap")
          .children(options.right),
    );

export interface ViewTab<Msg> {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
  /** Sent on a plain click instead of following the link; modified clicks open the link. */
  readonly onSelect?: Msg;
  readonly title?: string;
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
        ).children(tab.label);
      }),
    );
