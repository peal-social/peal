import type { Html } from "effect/ui/html";
import { Button, Toolbar } from "effect/ui/kit";
import type { IconNode } from "lucide";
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
      readonly kind: "separator";
    };

const controlClass = (variant: "brand" | "ghost" | "outline" = "ghost"): string =>
  cx(
    "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full text-ui-xs font-medium whitespace-nowrap outline-none transition-[background-color,border-color,color,opacity,box-shadow] duration-150 select-none focus-visible:ring-1 focus-visible:ring-brand-focus disabled:pointer-events-none disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
    variant === "brand"
      ? "bg-brand px-2.5 text-white shadow-button hover:bg-brand-hover active:bg-brand-pressed focus-visible:ring-offset-1 focus-visible:ring-offset-canvas"
      : variant === "outline"
        ? "hairline-strong bg-surface-2/65 px-2.5 text-ink-muted shadow-control hover:bg-surface-3 hover:text-foreground"
        : "px-2 text-ink-tertiary hover:bg-surface-3/70 hover:text-foreground",
  );

/**
 * Single-Tab-stop roving toolbar backed by `effect/ui/kit` `Toolbar`.
 * ArrowLeft / ArrowRight / Home / End traverse controls cleanly.
 */
export const uiToolbar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly ariaLabel: string;
    readonly controls: readonly ToolbarControl<Msg>[];
    readonly loopFocus?: boolean;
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
            .class(cx("inline-flex items-center gap-1", options.className)),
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
