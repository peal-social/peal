import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { ChevronLeft, X } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { buttonClasses } from "../primitives";

// DESIGN.md, Dialogs: Settings dialog (settingsDialogPx). The viewport puts
// the dialog's top at --settings-dialog-top and keeps 16px from the sides
// and the bottom while the window is narrower or shorter than the dialog;
// below `sm` the dialog is a full-screen sheet.
const viewportClass =
  "fixed inset-0 z-50 flex items-start justify-center px-4 pt-(--settings-dialog-top) max-sm:p-0";

const popupClass =
  "overlay-motion relative flex h-(--settings-dialog-height) max-h-(--settings-dialog-max-height) w-full max-w-(--settings-dialog-width) overflow-hidden rounded-overlay border border-hairline bg-card text-foreground shadow-dialog outline-none max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:rounded-none max-sm:border-0";

/** The pages' pane: 240px on the canvas, padded 17px at the sides and 40px above the search. */
const navPaneClass =
  "flex min-h-0 w-60 shrink-0 flex-col border-e border-hairline bg-canvas px-4.25 pt-10 pb-2 max-sm:w-full max-sm:border-e-0 max-sm:pt-14";

/** The page's pane: it scrolls on its own, 24px above the page, so the dialog never scrolls as a whole. */
const contentPaneClass =
  "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-card pt-6 max-sm:pt-0";

/** Below `sm`, the way back from a page to the list: the settings sidebar's back pill. */
const listBackClass =
  "inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full pr-3 pl-1.5 text-ui font-medium text-ink-muted outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus";

/**
 * The settings dialog (DESIGN.md, Dialogs: Settings dialog): the person's own
 * settings in a modal over the page they were on, `1020×632`, its top at
 * `10vh`, radius 12, a 1px hairline, `--card` and `--shadow-dialog` over the
 * modal backdrop. On the left the `240px` pages pane on the canvas (the
 * caller's `nav`: the settings sidebar's search and rows), then the page's
 * pane, which scrolls on its own. A `28px` round close button sits `13px`
 * from the top and the end, last in the popup, so the kit's first-field
 * focus lands in the search. Below `sm` it is a full-screen sheet showing
 * either the list (`listShown`) or the page, with a way back to the list.
 *
 * The dialog is named by `label`, the page open: its page title is the
 * page's own `h2`, drawn by the page.
 */
export const uiSettingsDialog = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    /** The dialog's accessible name: the page open. */
    readonly label: string;
    readonly closeLabel: string;
    /** The pages pane's landmark name. */
    readonly navLabel: string;
    readonly nav: View.Input<Msg, R>;
    readonly content: View.Input<Msg, R>;
    /**
     * The page open (its path): the page's pane is keyed by it, so another
     * page starts at the top rather than at the last one's scroll.
     */
    readonly contentKey: string;
    /** Below `sm`: the list shows in the page's place. */
    readonly listShown: boolean;
    /** Below `sm`, the way back from the page to the list. */
    readonly listLabel: string;
    readonly onShowList: Msg;
    readonly onClose: () => Msg;
    /** The kit's `Settled`: `false` once the dialog has faded out. */
    readonly onSettled?: (open: boolean) => Msg;
  },
) =>
  Dialog(h, {
    key: options.key,
    onEmit: (event) =>
      event._tag === "RequestedClose"
        ? options.onClose()
        : event._tag === "Settled"
          ? options.onSettled?.(event.open)
          : undefined,
    props: { open: options.open },
    view: (d) =>
      d.portal(h.div)?.children(
        d.backdrop(
          h.div.attr("data-slot", "settings-dialog-backdrop").class("modal-backdrop z-50"),
        ),
        d
          .viewport(h.div.attr("data-slot", "settings-dialog-viewport").class(viewportClass))
          .children(
            d
              .popup(
                h.div
                  .attrs({
                    "aria-label": options.label,
                    "data-list-shown": options.listShown ? "true" : "false",
                    "data-slot": "settings-dialog",
                  })
                  .class(popupClass),
              )
              .children(
                h.nav
                  .attrs({ "aria-label": options.navLabel, "data-slot": "settings-dialog-nav" })
                  .class(cx(navPaneClass, !options.listShown && "max-sm:hidden"))
                  .children(options.nav),
                h.div
                  .key(`settings-dialog-content:${options.contentKey}`)
                  .attrs({
                    "data-page": options.contentKey,
                    "data-slot": "settings-dialog-content",
                  })
                  .class(cx(contentPaneClass, options.listShown && "max-sm:hidden"))
                  .children(
                    h.div.class("px-3.25 pt-3.25 sm:hidden").children(
                      h.button
                        .attrs({ "data-slot": "settings-dialog-list", type: "button" })
                        .class(cx("cursor-pointer", listBackClass))
                        .on("click", () => options.onShowList)
                        .children(
                          icon(h, ChevronLeft, "size-3.5 shrink-0"),
                          h.span.class("truncate").children(options.listLabel),
                        ),
                    ),
                    options.content,
                  ),
                // The 28px round close button, 13px from the dialog's outer
                // edge (12px inside its border; the sheet below sm has
                // none), keeps its size on coarse pointers: its 44px hit
                // area is a centred ::after (globals.css).
                d
                  .close(
                    h.button
                      .attrs({
                        "aria-label": options.closeLabel,
                        "data-slot": "settings-dialog-close",
                      })
                      .class(
                        buttonClasses(
                          "ghost",
                          "icon-sm",
                          "absolute end-3 top-3 z-10 max-sm:end-3.25 max-sm:top-3.25",
                        ),
                      ),
                  )
                  .children(icon(h, X, "size-4")),
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
