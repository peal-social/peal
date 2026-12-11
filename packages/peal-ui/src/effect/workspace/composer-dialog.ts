import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { Maximize2, X } from "lucide";
import { icon } from "../icon";
import { TooltipTrigger } from "../overlays/tooltip-trigger";

// DESIGN.md, Dialogs: Composer dialog (`composerDialogPx`). The viewport sets
// the dialog's top at `--composer-dialog-top` (`13vh`) with 12px horizontal
// margin and 24px bottom clearance; below `sm` (`640px`) it becomes a
// full-screen sheet with safe-area bottom padding (`globals.css`).
const viewportClass =
  "fixed inset-0 z-50 flex items-start justify-center px-3 pt-(--composer-dialog-top) pb-6 max-sm:p-0";

const popupClass =
  "overlay-motion relative flex max-h-(--composer-dialog-max-height) w-full max-w-(--composer-dialog-width) flex-col overflow-hidden rounded-composer border border-hairline bg-card text-foreground shadow-dialog outline-none max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:rounded-none max-sm:border-0";

const headerClass =
  "flex h-(--composer-dialog-header-height) shrink-0 items-center justify-between gap-2 px-3";

const pillClass =
  "inline-flex h-6 items-center rounded-full border border-hairline bg-surface-2 px-2 text-mini font-medium text-ink-muted";

// 24x24 round ghost icon button in the 44px header; on coarse pointers it keeps
// its 24px visual box and expands to a centred 44x44 touch hit area via ::after
// (`globals.css`).
const headerIconButtonClass =
  "inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-ink-tertiary outline-none transition-[background-color,color] duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus";

const bodyClass = "min-h-0 flex-1 overflow-y-auto overscroll-contain";

/**
 * The modal post composer dialog (DESIGN.md, Dialogs: Composer dialog):
 * `750px` wide, `21px` radius (`rounded-composer`), `13vh` top, max height
 * `calc(100dvh - 16vh)`, `1px` `--hairline`, `--card` fill and `--shadow-dialog`
 * over `modal-backdrop`, using composer dialog spring timings (`300ms` surface,
 * `400ms` backdrop in, `280ms` out; instant under reduced motion). Below `sm`
 * (`640px`), renders as a full-screen sheet.
 *
 * Focus on open lands on any descendant marked with `autofocus` (such as
 * `#post-text` in `PostComposerPage`), and restores to the opener on close.
 */
export const uiComposerDialog = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    /** Context pill label (e.g., "New post"); also names the dialog via `d.title`. */
    readonly title: string;
    readonly closeLabel: string;
    /** Tooltip and `aria-label` for the optional Expand action. */
    readonly expandLabel?: string;
    /** Navigates to the full-page composer (`/posts/new`). */
    readonly onExpand?: () => Msg;
    readonly onClose: () => Msg;
    /** Forwarded from `Dialog`'s `Settled` event (`false` once faded out). */
    readonly onSettled?: (open: boolean) => Msg;
    readonly body: View.Input<Msg, R>;
    /** Optional popup `id` for pairing with an external `finalFocusFor` trigger. */
    readonly id?: string;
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
    props: {
      modal: true,
      open: options.open,
      ...(options.id === undefined ? {} : { id: options.id }),
    },
    view: (d) =>
      d.portal(h.div)?.children(
        d.backdrop(
          h.div
            .attrs({ "data-size": "composer", "data-slot": "composer-dialog-backdrop" })
            .class("modal-backdrop z-50"),
        ),
        d
          .viewport(h.div.attr("data-slot", "composer-dialog-viewport").class(viewportClass))
          .children(
            d
              .popup(
                h.div
                  .attrs({ "data-size": "composer", "data-slot": "composer-dialog" })
                  .class(popupClass),
              )
              .children(
                h.div
                  .attr("data-slot", "composer-dialog-header")
                  .class(headerClass)
                  .children(
                    d
                      .title(h.h2.attr("data-slot", "composer-dialog-pill").class(pillClass))
                      .children(options.title),
                    h.div
                      .attr("data-slot", "composer-dialog-actions")
                      .class("flex items-center gap-2")
                      .children(
                        options.onExpand !== undefined &&
                          options.expandLabel !== undefined &&
                          TooltipTrigger(h, {
                            key: `${options.key}-expand`,
                            onEmit: (event) =>
                              event._tag === "Pressed" ? options.onExpand?.() : undefined,
                            props: {
                              className: headerIconButtonClass,
                              label: options.expandLabel,
                              side: "bottom",
                              slot: "composer-dialog-expand",
                            },
                            slots: {
                              content: icon(h, Maximize2, "size-3.5"),
                            },
                          }),
                        d
                          .close(
                            h.button
                              .attrs({
                                "aria-label": options.closeLabel,
                                "data-slot": "composer-dialog-close",
                                type: "button",
                              })
                              .class(headerIconButtonClass),
                          )
                          .children(icon(h, X, "size-3.5")),
                      ),
                  ),
                h.div
                  .attr("data-slot", "composer-dialog-body")
                  .class(bodyClass)
                  .children(options.body),
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
