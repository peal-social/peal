import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Dialog as KitDialog } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type DialogParts = Component.Headless.Parts<typeof KitDialog>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const DialogBackdrop = <Msg>(
  h: Html.H<Msg>,
  dialog: DialogParts,
  options: ClassOption & { readonly subtle?: boolean | undefined } = {},
) =>
  dialog.backdrop(
    h.div.class(
      cn(
        "fixed inset-0 z-50 transition-opacity duration-160 ease-[var(--peal-ease-out)] " +
          "data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 data-[ending-style]:duration-110",
        options.subtle === true ? "bg-transparent" : "bg-black/35 dark:bg-black/55",
        options.class,
      ),
    ),
  );

export const DialogViewport = <Msg>(
  h: Html.H<Msg>,
  dialog: DialogParts,
  options: ClassOption & { readonly align?: "center" | "top" | undefined } = {},
) =>
  dialog.viewport(
    h.div.class(
      cn(
        "fixed inset-0 z-50 flex justify-center overflow-y-auto p-3 outline-none",
        options.align === "top" ? "items-start pt-[13vh]" : "items-center",
        options.class,
      ),
    ),
  );

const popupVariants = {
  default:
    "my-auto max-h-[calc(100dvh-1.5rem)] w-full max-w-[480px] overflow-y-auto overscroll-contain p-5 shadow-palette",
  /** Top-anchored floating Command Palette surface (720px wide, 450px max-h) */
  palette: "w-full max-w-[720px] max-h-[450px] overflow-hidden p-0 shadow-palette",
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
    h.div.class(
      cn(
        "relative flex flex-col rounded-canvas border-[0.5px] border-overlay " +
          "bg-surface-overlay text-[13px] text-ink-primary outline-none " +
          "transition-[opacity,translate,scale] duration-160 ease-[var(--peal-ease-out)] " +
          "data-[starting-style]:translate-y-1 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 " +
          "data-[ending-style]:translate-y-1 data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[ending-style]:duration-110",
        popupVariants[options.variant ?? "default"],
        options.class,
      ),
    ),
  );

export const DialogTitle = <Msg>(h: Html.H<Msg>, dialog: DialogParts, options: ClassOption = {}) =>
  dialog.title(
    h.h2.class(cn("m-0 text-[15px] leading-snug font-medium text-ink-primary", options.class)),
  );

export const DialogDescription = <Msg>(
  h: Html.H<Msg>,
  dialog: DialogParts,
  options: ClassOption = {},
) =>
  dialog.description(
    h.p.class(cn("m-0 mt-1 text-[13px] leading-normal text-ink-tertiary", options.class)),
  );

export const DialogFooter = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("mt-4 flex flex-wrap items-center justify-end gap-2", options.class));
