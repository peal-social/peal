import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ToasterRelay, ToastProvider } from "effect/ui/kit";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "./cx";
import { icon } from "./icon";

/** The 16px leading icon of a toast, by its `type`, in a colour over 3:1 on --popover. */
const toastIconOf = (
  type: string | undefined,
): { readonly node: IconNode; readonly tone: string } => {
  if (type === "error") {
    return { node: CircleAlert, tone: "text-destructive-text" };
  }

  if (type === "warning") {
    return { node: TriangleAlert, tone: "text-warning-text" };
  }

  if (type === "success") {
    return { node: CircleCheck, tone: "text-success-text" };
  }

  return { node: Info, tone: "text-ink-tertiary" };
};

/**
 * A toast that keeps a close button: an error or a warning, which the reader
 * may need more time with than the timeout gives (WCAG 2.2.1). A transient
 * informational toast has none; it leaves on its own, and its timer pauses
 * while the pointer or keyboard focus is on the stack.
 */
const toastClosable = (type: string | undefined): boolean => type === "error" || type === "warning";

/**
 * Wraps the app root in Effect UI's `ToastProvider` + `ToasterRelay`,
 * rendering toasts (DESIGN.md, Toasts): `384px` wide, `24px` from the
 * viewport's end and bottom, radius 12, a 1px `--hairline`, opaque
 * `--popover`, `--shadow-overlay`, padding 12, a 16px icon 8px before the
 * text, inside a `region` named in the reader's language with its F6 shortcut
 * (defaulting to `"Notifications (F6)"`).
 * `closeLabel` names a toast's close button, in the reader's language.
 */
const withToasts = <Msg, R = never>(
  h: Html.H<Msg>,
  content: View.Content<Msg, R>,
  options: { readonly closeLabel?: string; readonly regionLabel?: string } = {},
) =>
  ToastProvider(h, {
    props: { timeout: 5000 },
    view: (tp) =>
      h.div.class("contents").children(
        ToasterRelay(h, {}),
        content,
        tp
          .viewport(
            h.div
              .attrs({
                "aria-label": options.regionLabel ?? "Notifications (F6)",
                "data-slot": "toaster",
                role: "region",
              })
              .class(
                "pointer-events-none fixed top-auto inset-x-3 bottom-(--toast-raised-bottom) z-50 flex flex-col gap-2 sm:left-auto sm:right-(--toast-inset) sm:bottom-(--toast-inset) sm:w-(--toast-width)",
              ),
          )
          .children(
            ...tp.toasts.map((toast) => {
              const leading = toastIconOf(toast.type);

              return tp
                .root({
                  element: h.div
                    .attr("data-slot", "toast")
                    .class(
                      "pointer-events-auto relative flex min-h-10.5 w-full items-start gap-2 rounded-overlay border border-hairline bg-popover p-3 text-ui font-[400] text-popover-foreground shadow-overlay",
                    ),
                  toast,
                })
                .children(
                  icon(h, leading.node, cx("size-4 shrink-0", leading.tone)),
                  h.div.class("min-w-0 flex-1").children(
                    toast.title !== undefined &&
                      tp
                        .title({
                          element: h.p.class("leading-4 text-foreground"),
                          toast,
                        })
                        .children(toast.title),
                    toast.description !== undefined &&
                      tp
                        .description({
                          element: h.p.class(
                            "mt-0.5 text-ui-xs leading-copy text-muted-foreground tabular-nums",
                          ),
                          toast,
                        })
                        .children(toast.description),
                  ),
                  toastClosable(toast.type) &&
                    tp
                      .close({
                        element: h.button
                          .attrs({
                            "aria-label": options.closeLabel ?? "Close",
                            "data-slot": "toast-close",
                            type: "button",
                          })
                          .class(
                            "-m-0.5 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-tertiary transition-colors duration-(--speed-control-fade) ease-control outline-none hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
                          ),
                        toast,
                      })
                      .children(icon(h, X, "size-3.5")),
                );
            }),
          ),
      ),
  });

export { withToasts };
