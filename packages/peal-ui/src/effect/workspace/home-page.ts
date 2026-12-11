import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiSkeleton } from "../primitives";

/**
 * The workspace's Home (DESIGN.md, Home; `homePagePx`): the page is a size
 * container named `home-page`, which the `home-wide:` variant reads. Wider
 * than `800px` its one column, at most `1080px` (`--home-content-width`),
 * sits `56px` from the panel's edges (`--home-padding-x`), centred, `70px`
 * under the location header (`--home-top`); at `800px` and narrower it
 * takes a detail page's one-column padding: `24px` under the header, `16px`
 * at the sides (`24px` from `sm` up). Under the column, `64px`.
 *
 * The header: the workspace's `22px` mark, then `24px` below it the page
 * title, an `h2` in `title2` at weight `600` on a `32px` line, and its
 * description (`regular` at weight `450` in `--muted-foreground`) `6px`
 * under it. The sections follow `32px` below, `44px` apart. While the
 * workspace's name isn't known (`title` is `null`) the mark and the title
 * are skeletons of their size, so no id shows in their place.
 */
export const uiHomePage = <Msg, RA = never, RS = never>(
  h: Html.H<Msg>,
  options: {
    /** The workspace's name; `null` until it is known. */
    readonly title: string | null;
    readonly description: string;
    /** Above everything, such as a read failure's alert. */
    readonly alert?: View.Input<Msg, RA>;
  },
  ...sections: readonly View.Input<Msg, RS>[]
) =>
  h.div
    .attr("data-slot", "home-page")
    .class("@container/home-page flex min-h-full flex-col")
    .children(
      h.div
        .class(
          "flex w-full justify-center px-4 pt-6 pb-16 sm:px-6 home-wide:px-(--home-padding-x) home-wide:pt-(--home-top)",
        )
        .children(
          h.div
            .attr("data-slot", "home-page-column")
            .class("flex w-full max-w-(--home-content-width) min-w-0 flex-col")
            .children(
              options.alert !== undefined && h.div.class("mb-3").children(options.alert),
              h.header
                .attr("data-slot", "home-page-header")
                .class("flex min-w-0 flex-col")
                .children(
                  options.title === null
                    ? uiSkeleton(h, "size-5.5 rounded-sm")
                    : uiWorkspaceMark(h, options.title),
                  options.title === null
                    ? h.div
                        .attrs({ "aria-hidden": "true", "data-slot": "home-page-title-skeleton" })
                        .class("mt-6 flex h-8 items-center")
                        .children(uiSkeleton(h, "h-6 w-48"))
                    : h.h2
                        .class(
                          "mt-6 text-title2 leading-8 font-semibold wrap-break-word text-foreground",
                        )
                        .children(options.title),
                  h.p
                    .class("mt-1.5 text-ui-lg font-normal text-muted-foreground")
                    .children(options.description),
                ),
              h.div.class("mt-8 flex min-w-0 flex-col gap-11").children(...sections),
            ),
        ),
    );

/**
 * A workspace's mark: its initial in white on `--brand`, `22px` square with
 * `4px` corners and `mini` text at weight `600`. Decoration: the workspace's
 * name is written beside it.
 */
export const uiWorkspaceMark = <Msg>(h: Html.H<Msg>, name: string) =>
  h.span
    .attrs({ "aria-hidden": "true", "data-slot": "workspace-mark" })
    .class(
      "inline-grid size-5.5 shrink-0 place-items-center rounded-sm bg-brand text-ui-xs font-semibold text-white",
    )
    .children((Array.from(name.trim())[0] ?? "P").toUpperCase());

/**
 * The "Get started" block, shown while the workspace isn't set up: a `1px`
 * dashed `--hairline-strong` border with `12px` corners across the column,
 * padded `48px` above and below, centred: an illustration, then `16px` below
 * it its title (an `h2`, `small` at weight `500`), the description (`mini` at
 * weight `450` in `--muted-foreground`, wrapping within `480px`) `4px` under
 * it, and its buttons (`28px` pills, the first `brand`) `12px` below, `8px`
 * apart.
 *
 * While it isn't known yet whether the block shows (`pending`), it keeps its
 * place as a skeleton of its own height: the same block, hidden from
 * assistive tech, its content invisible, on the shimmer fill.
 */
export const uiSetupBlock = <Msg, RI = never, RA = never>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly title: string;
    readonly description: string;
    readonly illustration?: View.Input<Msg, RI>;
    readonly actions: readonly View.Input<Msg, RA>[];
    readonly pending?: boolean;
  },
) =>
  h.section
    .attrs(
      options.pending === true
        ? { "aria-hidden": "true", "data-slot": "setup-block-skeleton" }
        : { "aria-labelledby": options.id, "data-slot": "setup-block" },
    )
    .class(
      cx(
        "flex min-w-0 flex-col items-center rounded-xl border border-dashed px-6 py-12 text-center",
        options.pending === true
          ? "border-transparent bg-shimmer *:invisible"
          : "border-hairline-strong",
      ),
    )
    .children(
      options.illustration !== undefined &&
        h.div
          .attr("data-slot", "setup-block-illustration")
          .class("mb-4 flex max-h-25 items-center justify-center")
          .children(options.illustration),
      h.h2
        .attrs({ id: options.pending === true ? undefined : options.id })
        .class("max-w-120 text-ui font-medium text-balance text-foreground")
        .children(options.title),
      h.p
        .class("mt-1 max-w-120 text-ui-xs leading-copy text-balance text-muted-foreground")
        .children(options.description),
      h.div.class("mt-3 flex flex-wrap justify-center gap-2").children(...options.actions),
    );

/**
 * One quick action: a link drawn as a `28px` ghost row (padding `0 8px`,
 * `8px` corners), its `16px` icon in `--ink-tertiary`, `8px` before its label
 * (`small` at weight `500`) and, `8px` after it, a `mini` line in
 * `--ink-muted` that truncates. The `--control-hover` tint under the pointer,
 * fading over `150ms`; a `1px` `--brand-focus` focus outline; `44px` tall on
 * coarse pointers.
 */
export const uiQuickAction = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly href: string;
    readonly icon: IconNode;
    readonly label: string;
    readonly detail?: string;
  },
) =>
  h.li.class("flex min-w-0").children(
    h.a
      .attrs({ "data-slot": "quick-action", href: options.href })
      .class(
        "flex h-7 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 outline-none transition-[background-color] duration-(--speed-control-fade) ease-control hover:bg-control-hover focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-brand-focus",
      )
      .children(
        icon(h, options.icon, "size-4 shrink-0 text-ink-tertiary"),
        h.span
          .class("shrink-0 text-ui font-medium whitespace-nowrap text-foreground")
          .children(options.label),
        options.detail !== undefined &&
          h.span.class("min-w-0 truncate text-ui-xs text-ink-muted").children(options.detail),
      ),
  );

/**
 * The quick actions: one row of three wider than `800px`, one under the
 * other narrower, `4px` apart, set `8px` out so their icons line up with the
 * column's edge.
 */
export const uiQuickActions = <Msg, R = never>(
  h: Html.H<Msg>,
  options: { readonly label: string },
  ...actions: readonly View.Input<Msg, R>[]
) =>
  h.ul
    .attrs({ "aria-label": options.label, "data-slot": "quick-actions" })
    .class("-mx-2 grid min-w-0 gap-1 home-wide:grid-cols-3")
    .children(...actions);
