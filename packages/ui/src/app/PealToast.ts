import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Component } from "effect/ui";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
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

/**
 * True for a dialog or a menu of the app. A frame on top of the page (a support chat, a developer
 * overlay) may raise itself again each time the toasts do, and the two would never stop.
 */
const isOtherPopoverOpening = (event: Event, self: HTMLElement): boolean => {
  const target = event.target;
  const view = self.ownerDocument.defaultView;

  if (
    target === self ||
    view === null ||
    !(target instanceof view.HTMLElement) ||
    target instanceof view.HTMLIFrameElement ||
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

const toastToneIcon: Readonly<Record<PealToastTone, PealIconNode>> = {
  danger: pealIcons.circleAlert,
  info: pealIcons.info,
  success: pealIcons.circleCheck,
  warning: pealIcons.triangleAlert,
};

const toastToneIconColor: Readonly<Record<PealToastTone, string>> = {
  danger: "text-ui-tag-red-icon",
  info: "text-ui-fg-base",
  success: "text-ui-tag-green-icon",
  warning: "text-ui-tag-orange-icon",
};

const renderToastIcon = <M>(h: Html.H<M>, tone: PealToastTone) =>
  pealIcon(h, toastToneIcon[tone], cx("mt-0.5 h-4 w-4 shrink-0", toastToneIconColor[tone]));

const renderToastAction = <M>(
  h: Html.H<M>,
  { onAction }: Pick<PealToastStackOptions<M>, "onAction">,
  { actionLabel, id }: PealToastItem,
  className?: string,
) =>
  actionLabel === undefined || onAction === undefined
    ? null
    : h.button
        .attrs({ type: "button" })
        .class(
          cx(
            "tap shrink-0 cursor-pointer rounded-[4px] txt-compact-small-plus text-ui-fg-interactive transition-fg outline-hidden hover:text-ui-fg-interactive-hover focus-visible:shadow-borders-focus",
            className,
          ),
        )
        .on("click", onAction(id))
        .children(actionLabel);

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
            "pointer-events-none fixed top-16 right-5 bottom-auto z-[60] flex w-[calc(100vw-2.5rem)] max-w-sm flex-col gap-2 max-sm:right-auto max-sm:left-1/2 max-sm:-translate-x-1/2 sm:top-auto",
            options.aboveFooter === true ? "sm:bottom-22" : "sm:bottom-5",
          ),
        ),
      ).children(
        options.toasts.map((toast) =>
          h.div
            .key(toast.id)
            .attrs({ role: toast.tone === "danger" ? "alert" : "status" })
            .class(
              "motion-toast pointer-events-auto flex w-full items-start gap-3 overflow-hidden rounded-lg bg-ui-bg-component p-3 text-ui-fg-base shadow-elevation-flyout",
            )
            .children(
              renderToastIcon(h, toast.tone),
              h.div
                .class("min-w-0 flex-1 wrap-anywhere")
                .children(
                  h.p.class("txt-compact-small-plus text-ui-fg-base").children(toast.title),
                  toast.description !== undefined &&
                    h.p.class("mt-0.5 txt-small text-ui-fg-subtle").children(toast.description),
                  toast.description !== undefined && renderToastAction(h, options, toast, "mt-1.5"),
                ),
              toast.description === undefined && renderToastAction(h, options, toast),
              h.button
                .attrs({
                  "aria-label": "Dismiss notification",
                  "data-slot": "toast-close",
                  type: "button",
                })
                .class(
                  "-my-0.5 inline-flex h-6 w-6 shrink-0 pointer-coarse:-my-3 pointer-coarse:-mr-2 cursor-pointer items-center justify-center rounded-md text-ui-fg-muted transition-fg hover:bg-ui-bg-component-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-borders-focus",
                )
                .on("click", options.onDismiss(toast.id))
                .children(pealIcon(h, pealIcons.x, "h-3.5 w-3.5")),
            ),
        ),
      ),
  });
};
