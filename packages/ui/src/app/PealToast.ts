import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Component } from "effect/ui";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealButton } from "./PealButton.ts";
import type { PealIconNode } from "./PealIcon.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";

export type PealToastTone = "success" | "info" | "warning" | "danger";

export interface PealToastItem {
  /** Shows a button that sends the stack's `onAction` with this toast's ID. */
  readonly actionLabel?: string | undefined;
  readonly description?: string | undefined;
  readonly id: string;
  readonly title: string;
  readonly tone: PealToastTone;
}

export interface PealToastStackOptions<M> {
  /** Set while a dialog as tall as the window is open, so toasts stay off the buttons in its footer. */
  readonly aboveFooter?: boolean;
  readonly onAction?: (id: string) => M;
  readonly onDismiss: (id: string) => M;
  readonly toasts: readonly PealToastItem[];
}

const isOtherPopoverOpening = (event: Event, self: HTMLElement): boolean => {
  const target = event.target;
  const view = self.ownerDocument.defaultView;

  if (
    target === self ||
    view === null ||
    !(target instanceof view.HTMLElement) ||
    !target.hasAttribute("popover")
  ) {
    return false;
  }

  return "newState" in event && event.newState === "open";
};

const KeepToastOnTop = Mount.makeStream("PealToastStackKeepOnTop", {}, (node: HTMLDivElement) => {
  const ownerDocument = node.ownerDocument;

  if (ownerDocument === null || !("showPopover" in node)) {
    return Stream.empty;
  }

  return Stream.callback<typeof Component.noop>(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const raise = () => {
          try {
            if (node.isConnected && node.matches(":popover-open")) {
              node.hidePopover();
              node.showPopover();
            }
          } catch {
            // Synthetic test hosts may not implement the Popover API.
          }
        };

        ownerDocument.addEventListener(
          "beforetoggle",
          (event) => {
            if (isOtherPopoverOpening(event, node)) {
              queueMicrotask(raise);
            }
          },
          { capture: true, signal: controller.signal },
        );

        return controller;
      }),
      (controller) =>
        Effect.sync(() => {
          controller.abort();
        }),
    ),
  );
});

const PealToastViewport = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PealToastViewport",
  restore: false,
}).make({
  init: () => null,
  parts: (builders) => ({
    viewport: builders.part("div", (builder) =>
      builder
        .attrs({ "aria-label": "Notifications", "data-slot": "toaster", role: "region" })
        .popover("manual", true)
        .onMount(KeepToastOnTop()),
    ),
  }),
  update: () => null,
});

const nonSuccessIcon: Readonly<Record<Exclude<PealToastTone, "success">, PealIconNode>> = {
  danger: pealIcons.circleAlert,
  info: pealIcons.info,
  warning: pealIcons.triangleAlert,
};

const nonSuccessIconColor: Readonly<Record<Exclude<PealToastTone, "success">, string>> = {
  danger: "text-red-600 dark:text-red-400",
  info: "text-[#415eee] dark:text-[#c3cffc]",
  warning: "text-amber-600 dark:text-amber-400",
};

const renderToastIcon = <M>(h: Html.H<M>, tone: PealToastTone) => {
  if (tone === "success") {
    return h.span
      .attr("aria-hidden", "true")
      .class(
        "mt-0.5 inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-foreground text-background",
      )
      .children(pealIcon(h, pealIcons.check, "h-2.5 w-2.5", 2.5));
  }

  return pealIcon(
    h,
    nonSuccessIcon[tone],
    cx("mt-0.5 h-4 w-4 shrink-0", nonSuccessIconColor[tone]),
  );
};

const renderToastAction = <M>(
  h: Html.H<M>,
  { onAction }: Pick<PealToastStackOptions<M>, "onAction">,
  { actionLabel, id }: PealToastItem,
  className?: string,
) =>
  actionLabel === undefined || onAction === undefined
    ? null
    : pealButton(h, {
        children: [actionLabel],
        ...(className !== undefined ? { className } : {}),
        onPress: onAction(id),
        size: "sm",
        variant: "secondary",
      });

/**
 * Calm non-layout-shifting floating toast notifications rendered in the top layer (`popover="manual"`)
 * so toasts remain visible and interactive above open `pealModal` and `pealCommandPalette` dialogs.
 */
export const pealToastStack = <M>(h: Html.H<M>, options: PealToastStackOptions<M>) => {
  if (Array.isReadonlyArrayEmpty(options.toasts)) {
    return null;
  }

  return PealToastViewport(h, {
    key: "peal-toast-viewport",
    view: ({ viewport }) =>
      viewport(
        h.div.class(
          cx(
            "pointer-events-none fixed top-16 right-5 bottom-auto z-[60] flex w-[calc(100vw-2.5rem)] max-w-sm flex-col items-end gap-2 max-sm:right-auto max-sm:left-1/2 max-sm:-translate-x-1/2 max-sm:items-center sm:top-auto",
            options.aboveFooter === true ? "sm:bottom-22" : "sm:bottom-5",
          ),
        ),
      ).children(
        options.toasts.map((toast) =>
          h.div
            .key(toast.id)
            .attrs({ role: toast.tone === "danger" ? "alert" : "status" })
            .class(
              cx(
                "pointer-events-auto flex w-full gap-2.5 rounded-2xl border border-gray-200 bg-white px-4 py-3 shadow-lg shadow-black/10 dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/60",
                toast.description === undefined ? "items-center" : "items-start",
              ),
            )
            .children(
              renderToastIcon(h, toast.tone),
              h.div
                .class("min-w-0 flex-1 space-y-0.5 wrap-anywhere")
                .children(
                  h.p
                    .class("text-[13px] font-medium leading-snug text-foreground")
                    .children(toast.title),
                  toast.description !== undefined &&
                    h.p
                      .class("text-xs leading-snug text-muted-foreground")
                      .children(toast.description),
                  toast.description !== undefined && renderToastAction(h, options, toast, "mt-2"),
                ),
              toast.description === undefined && renderToastAction(h, options, toast),
              h.button
                .attrs({
                  "aria-label": "Dismiss notification",
                  "data-slot": "toast-close",
                  type: "button",
                })
                .class(
                  "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                )
                .on("click", options.onDismiss(toast.id))
                .children(pealIcon(h, pealIcons.x, "h-3.5 w-3.5")),
            ),
        ),
      ),
  });
};
