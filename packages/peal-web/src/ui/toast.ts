import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { ToastData, ToastProvider } from "effect/ui/kit";
import { AlertCircle, CheckCircle2, Info, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";

export type ToastProviderParts = Component.Headless.Parts<typeof ToastProvider>;
export type ToastRequestMessage = Component.Shared.Receives<typeof ToastProvider>;

const makeToastAdd = (toast: ToastData): ToastRequestMessage => ({
  _tag: "RequestedAdd",
  toast,
});

/** Posts or refreshes a low-priority success toast (`3.2s` auto-dismiss). */
export const toastSuccess = (
  id: string,
  title: string,
  description?: string,
): ToastRequestMessage =>
  makeToastAdd({
    id,
    title,
    ...(description === undefined ? {} : { description }),
    type: "success",
    timeout: 3200,
    priority: "low",
  });

/** Posts or refreshes a high-priority assertive error toast (`5.5s` auto-dismiss). */
export const toastError = (id: string, title: string, description?: string): ToastRequestMessage =>
  makeToastAdd({
    id,
    title,
    ...(description === undefined ? {} : { description }),
    type: "error",
    timeout: 5500,
    priority: "high",
  });

/** Posts or refreshes an informational toast (`4s` auto-dismiss). */
export const toastInfo = (id: string, title: string, description?: string): ToastRequestMessage =>
  makeToastAdd({
    id,
    title,
    ...(description === undefined ? {} : { description }),
    type: "info",
    timeout: 4000,
    priority: "low",
  });

const toastIconFor = <Msg>(h: Html.H<Msg>, type: string | undefined, hasDescription: boolean) => {
  const align = hasDescription ? "mt-0.5 size-4 shrink-0" : "size-4 shrink-0";
  switch (type) {
    case "success":
      return icon(h, CheckCircle2, { class: `${align} text-success-text` });
    case "error":
      return icon(h, AlertCircle, { class: `${align} text-danger-text` });
    default:
      return icon(h, Info, { class: `${align} text-brand-soft-foreground` });
  }
};

/**
 * Peal bottom-right stacked toast viewport wrapping `effect/ui/kit` `ToastProvider`
 * parts. Uses top-layer popover positioning so toasts float above modals without
 * ever shifting page layout or re-rendering screen content.
 */
export const PealToastViewport = <Msg>(h: Html.H<Msg>, toastProvider: ToastProviderParts) =>
  toastProvider
    .viewport(
      h.div
        .attr("aria-label", t("nav.notifications"))
        .class(
          "pointer-events-none fixed inset-auto right-4 bottom-4 m-0 w-[min(320px,calc(100vw-2rem))] " +
            "overflow-visible border-0 bg-transparent p-0 text-ink-primary outline-none " +
            "mobile:right-3 mobile:bottom-[80px] mobile:left-3 mobile:w-auto",
        ),
    )
    .children(
      ...toastProvider.toasts.map((toast) =>
        toastProvider
          .root({
            toast,
            element: h.div.class(
              cn(
                "peal-toast pointer-events-auto absolute right-0 bottom-0 left-0 rounded-canvas " +
                  "border-[0.5px] border-overlay bg-surface-overlay shadow-popover outline-none select-none " +
                  "focus-visible:outline-[1.5px] focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)]",
                toast.type === "error" && "border-danger-text/30",
              ),
            ),
          })
          .children(
            toastProvider
              .content({
                toast,
                element: h.div.class(
                  cn(
                    "flex gap-2.5 px-3.5 py-2.5 transition-opacity duration-150 " +
                      "data-[behind]:opacity-0 data-[expanded]:opacity-100",
                    toast.description === undefined ? "items-center" : "items-start",
                  ),
                ),
              })
              .children(
                toastIconFor(h, toast.type, toast.description !== undefined),
                h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                  toast.title === undefined
                    ? undefined
                    : toastProvider
                        .title({
                          toast,
                          element: h.div.class(
                            "text-[13px] leading-snug font-medium break-words text-ink-primary",
                          ),
                        })
                        .children(toast.title),
                  toast.description === undefined
                    ? undefined
                    : toastProvider
                        .description({
                          toast,
                          element: h.div.class(
                            "text-xs leading-snug break-words text-ink-tertiary",
                          ),
                        })
                        .children(toast.description),
                ),
                toastProvider
                  .close({
                    toast,
                    element: h.button
                      .attr("aria-label", t("common.close"))
                      .class(
                        "-mr-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center " +
                          "rounded-full text-ink-tertiary transition-[background-color,color] duration-120 " +
                          "hover:bg-surface-overlay-control hover:text-ink-primary",
                      ),
                  })
                  .children(icon(h, X, { class: "size-3" })),
              ),
          ),
      ),
    );
