import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { dialogBackdropClass, dialogPopupClass, dialogViewportClass } from "#ui/surface";

export { Dialog };

export type DialogParts = Component.Headless.Parts<typeof Dialog>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const DialogPortal = <Msg>(h: Html.H<Msg>, dialog: DialogParts, options: ClassOption = {}) =>
  dialog.portal(h.div.class(cn(options.class)));

export const DialogBackdrop = <Msg>(
  h: Html.H<Msg>,
  dialog: DialogParts,
  options: ClassOption & { readonly subtle?: boolean | undefined } = {},
) =>
  dialog.backdrop(
    h.div.class(
      cn(
        dialogBackdropClass,
        options.subtle === true && "bg-transparent dark:bg-transparent",
        options.class,
      ),
    ),
  );

const viewportAlignClass = {
  center: "items-center",
  top: "items-start pt-[13vh]",
  right: "items-stretch justify-end p-2",
} as const;

export const DialogViewport = <Msg>(
  h: Html.H<Msg>,
  dialog: DialogParts,
  options: ClassOption & { readonly align?: keyof typeof viewportAlignClass | undefined } = {},
) =>
  dialog.viewport(
    h.div.class(
      cn(dialogViewportClass, viewportAlignClass[options.align ?? "center"], options.class),
    ),
  );

const popupVariants = {
  default:
    "my-auto max-h-[calc(100dvh-1.5rem)] w-full max-w-[480px] overflow-y-auto overscroll-contain p-5 shadow-palette",
  /** Top-anchored floating Command Palette surface (720px wide, 450px max-h) */
  palette: "w-full max-w-[720px] max-h-[450px] overflow-hidden p-0 shadow-palette",
  /** Right-hand floating sheet (360px wide, full height inset 8px) */
  "sheet-right":
    "flex h-full max-h-[calc(100dvh-1rem)] w-[360px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0 shadow-palette " +
    "data-[starting-style]:translate-x-3 data-[ending-style]:translate-x-3 " +
    "data-[starting-style]:scale-100 data-[ending-style]:scale-100",
} as const;

export type DialogPopupVariant = keyof typeof popupVariants;

export const DialogPopup = <Msg>(
  h: Html.H<Msg>,
  dialog: DialogParts,
  options: ClassOption & {
    readonly variant?: DialogPopupVariant | undefined;
  } = {},
) =>
  dialog.popup(
    h.div.class(cn(dialogPopupClass, popupVariants[options.variant ?? "default"], options.class)),
  );

export const DialogTitle = <Msg>(h: Html.H<Msg>, dialog: DialogParts, options: ClassOption = {}) =>
  dialog.title(
    h.h2.class(cn("text-ink-primary m-0 text-[15px] leading-snug font-medium", options.class)),
  );

export const DialogDescription = <Msg>(
  h: Html.H<Msg>,
  dialog: DialogParts,
  options: ClassOption = {},
) =>
  dialog.description(
    h.p.class(cn("text-ink-tertiary m-0 mt-1 text-[13px] leading-normal", options.class)),
  );

export const DialogFooter = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("mt-4 flex flex-wrap items-center justify-end gap-2", options.class));
