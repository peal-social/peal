import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ToasterRelay, ToastProvider } from "effect/ui/kit";
import { X } from "lucide";
import { cx } from "./cx";
import { icon } from "./icon";

const toastBorderClass = (type: string | undefined): string => {
  if (type === "error") {
    return "border-destructive/40";
  }

  if (type === "success") {
    return "border-success/35";
  }

  return "border-hairline-strong";
};

/**
 * Wraps the app root in Effect UI's `ToastProvider` + `ToasterRelay`,
 * rendering toasts on Peal's floating overlay surface (`--popover` +
 * `--shadow-overlay`) inside a `region` named "Notifications".
 */
const withToasts = <Msg, R = never>(h: Html.H<Msg>, content: View.Content<Msg, R>) =>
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
                "aria-label": "Notifications",
                "data-slot": "toaster",
                role: "region",
              })
              .class(
                "pointer-events-none fixed top-auto inset-x-3 bottom-14 z-50 flex flex-col gap-2 sm:left-auto sm:right-4 sm:w-full sm:max-w-sm",
              ),
          )
          .children(
            ...tp.toasts.map((toast) =>
              tp
                .root({
                  element: h.div
                    .attr("data-slot", "toast")
                    .class(
                      cx(
                        "hairline-strong bg-popover/96 text-popover-foreground shadow-overlay pointer-events-auto relative overflow-hidden rounded-xl p-3 text-ui leading-copy backdrop-blur-xl",
                        toastBorderClass(toast.type),
                      ),
                    ),
                  toast,
                })
                .children(
                  h.div.class("flex items-start justify-between gap-2").children(
                    h.div.class("min-w-0 flex-1").children(
                      toast.title !== undefined &&
                        tp
                          .title({
                            element: h.p.class("font-medium text-foreground"),
                            toast,
                          })
                          .children(toast.title),
                      toast.description !== undefined &&
                        tp
                          .description({
                            element: h.p.class("mt-0.5 text-xs text-muted-foreground tabular-nums"),
                            toast,
                          })
                          .children(toast.description),
                    ),
                    tp
                      .close({
                        element: h.button
                          .attrs({
                            "aria-label": "Close",
                            "data-slot": "toast-close",
                            type: "button",
                          })
                          .class(
                            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                          ),
                        toast,
                      })
                      .children(icon(h, X, "size-3.5")),
                  ),
                ),
            ),
          ),
      ),
  });

export { withToasts };
