import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, Popover, Toolbar } from "effect/ui/kit";
import type { IconNode } from "lucide";
import { overlayPlacementPx } from "../../lib/design-tokens";
import { cx } from "../cx";
import { icon } from "../icon";

export type ToolbarControl<Msg> =
  | {
      readonly kind: "button";
      readonly value: string;
      readonly label: string;
      readonly icon?: IconNode;
      readonly variant?: "brand" | "ghost" | "outline";
      readonly disabled?: boolean;
      readonly ariaLabel?: string;
      readonly onPress: Msg;
    }
  | {
      readonly kind: "link";
      readonly value: string;
      readonly label: string;
      readonly href: string;
      readonly icon?: IconNode;
      readonly variant?: "brand" | "ghost" | "outline";
      readonly ariaLabel?: string;
      readonly external?: boolean;
    }
  | {
      /**
       * A pill that opens a popover (DESIGN.md, Overlay placement): `4px`
       * below it, aligned to its start. Opened by a press, focus goes to the
       * first field of `content`; Escape closes it and gives focus back to
       * the pill, which keeps its pressed fill while it is open. The popup
       * is a dialog named as the pill (`ariaLabel`, else `label`).
       */
      readonly kind: "popover";
      readonly key: string;
      readonly value: string;
      readonly label: string;
      readonly icon?: IconNode;
      readonly variant?: "brand" | "ghost" | "outline";
      readonly ariaLabel?: string;
      readonly open: boolean;
      readonly onOpen: () => Msg;
      readonly onClose: () => Msg;
      readonly content: View.Input<Msg>;
      readonly popupClassName?: string;
    }
  | {
      readonly kind: "separator";
    };

// The toolbar's pills are the 28px toolbar buttons (DESIGN.md, Form controls):
// padding 0 10px (8px before a leading icon), a 4px gap, mini text at weight
// 500 and a 14px icon. Ghost by default ("header and toolbar text and icon
// buttons"); they keep their hover look while their popover is open.
const controlClass = (variant: "brand" | "ghost" | "outline" = "ghost"): string =>
  cx(
    "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full px-2.5 text-ui-xs font-medium whitespace-nowrap outline-none transition-[background-color,border-color,color,opacity,box-shadow] duration-(--speed-control-fade) ease-control select-none has-[>svg:first-child]:pl-2 focus-visible:ring-1 focus-visible:ring-brand-focus disabled:pointer-events-none disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
    variant === "brand"
      ? "bg-brand text-white shadow-panel hover:bg-brand-hover active:bg-brand-pressed focus-visible:ring-offset-1 focus-visible:ring-offset-canvas"
      : variant === "outline"
        ? "bg-transparent text-ink-muted shadow-control-ring hover:bg-control-hover hover:text-foreground aria-expanded:bg-control-hover aria-expanded:text-foreground aria-expanded:shadow-control-ring-pressed"
        : "text-ink-tertiary hover:bg-control-hover hover:text-foreground aria-expanded:bg-control-hover aria-expanded:text-foreground",
  );

/** A popover's surface (DESIGN.md, Overlay placement: Surfaces). */
const popoverPopupClass =
  "w-72 rounded-overlay border border-hairline bg-popover p-3 text-ui leading-copy text-popover-foreground shadow-overlay outline-none";

/** Pixels a popover keeps from the viewport's edges when it flips or shifts. */
const popoverCollisionPadding = 8;

/**
 * Single-Tab-stop roving toolbar backed by `effect/ui/kit` `Toolbar`.
 * ArrowLeft / ArrowRight / Home / End traverse controls cleanly; a popover
 * control's pill is one of its items.
 */
export const uiToolbar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly ariaLabel: string;
    readonly controls: readonly ToolbarControl<Msg>[];
    readonly loopFocus?: boolean;
    /** Space between the controls: `4px` (the default) or `8px`. */
    readonly gap?: "default" | "wide";
    readonly className?: string;
  },
) => {
  const items = options.controls.flatMap((control) =>
    control.kind === "separator"
      ? []
      : [
          {
            ...(control.kind === "button" && control.disabled !== undefined
              ? { disabled: control.disabled }
              : {}),
            value: control.value,
          },
        ],
  );

  return Toolbar(h, {
    key: options.key,
    props: {
      items,
      loopFocus: options.loopFocus ?? true,
    },
    view: (toolbar) =>
      toolbar
        .root(
          h.div
            .attrs({
              "aria-label": options.ariaLabel,
              "data-slot": "toolbar",
            })
            .class(
              cx(
                "inline-flex flex-wrap items-center",
                options.gap === "wide" ? "gap-2" : "gap-1",
                options.className,
              ),
            ),
        )
        .children(
          ...options.controls.map((control) => {
            if (control.kind === "separator") {
              return toolbar.separator(
                h.div.attr("data-slot", "toolbar-separator").class("mx-1 h-4 w-px bg-hairline"),
              );
            }

            if (control.kind === "link") {
              return toolbar
                .link({
                  element: h.a
                    .attrs({
                      ...(control.ariaLabel !== undefined
                        ? { "aria-label": control.ariaLabel }
                        : {}),
                      "data-slot": "toolbar-link",
                      href: control.href,
                      ...(control.external === true
                        ? { rel: "noreferrer noopener", target: "_blank" }
                        : {}),
                    })
                    .class(controlClass(control.variant)),
                  value: control.value,
                })
                .children(
                  control.icon !== undefined && icon(h, control.icon, "size-3.5"),
                  h.span.children(control.label),
                );
            }

            if (control.kind === "popover") {
              return Popover(h, {
                key: control.key,
                onEmit: (event) => {
                  let result: Msg | undefined;

                  if (event._tag === "RequestedOpen") {
                    result = control.onOpen();
                  } else if (event._tag === "RequestedClose") {
                    result = control.onClose();
                  }

                  return result;
                },
                props: {
                  align: "start",
                  collisionPadding: popoverCollisionPadding,
                  open: control.open,
                  side: "bottom",
                  sideOffset: overlayPlacementPx.popoverOffset,
                },
                view: (popover) =>
                  h.div.class("inline-flex").children(
                    toolbar
                      .button({
                        element: popover.trigger({
                          element: h.button
                            .attrs({
                              ...(control.ariaLabel !== undefined
                                ? { "aria-label": control.ariaLabel }
                                : {}),
                              "data-slot": "toolbar-button",
                              type: "button",
                            })
                            .class(controlClass(control.variant)),
                        }),
                        value: control.value,
                      })
                      .children(
                        control.icon !== undefined && icon(h, control.icon, "size-3.5"),
                        h.span.children(control.label),
                      ),
                    popover.portal(h.div)?.children(
                      popover
                        .positioner(
                          h.div
                            .attr("data-slot", "popover-positioner")
                            .class("z-50 m-0 overflow-visible border-0 bg-transparent p-0"),
                        )
                        .children(
                          popover
                            .popup(
                              h.div
                                // The popup is a dialog: it takes the
                                // pill's name, so it is announced as
                                // what the pill opens.
                                .attrs({
                                  "aria-label": control.ariaLabel ?? control.label,
                                  "data-slot": "popover-popup",
                                })
                                .class(cx(popoverPopupClass, control.popupClassName)),
                            )
                            .children(control.content),
                        ),
                    ) ?? null,
                  ),
              });
            }

            return Button(h, {
              element: toolbar.button({
                element: h.button
                  .attrs({
                    ...(control.ariaLabel !== undefined ? { "aria-label": control.ariaLabel } : {}),
                    "data-slot": "toolbar-button",
                    type: "button",
                  })
                  .class(controlClass(control.variant)),
                value: control.value,
              }),
              onPress: control.onPress,
              props: control.disabled !== undefined ? { disabled: control.disabled } : {},
            }).children(
              control.icon !== undefined && icon(h, control.icon, "size-3.5"),
              h.span.children(control.label),
            );
          }),
        ),
  });
};
