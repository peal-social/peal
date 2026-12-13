import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { FileDrop as KitFileDrop } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { buttonVariants, type ButtonSize, type ButtonVariant } from "#ui/button";

export type FileDropParts = Component.Headless.Parts<typeof KitFileDrop>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const FileDropRoot = <Msg>(h: Html.H<Msg>, drop: FileDropParts, options: ClassOption = {}) =>
  drop.root(
    h.div.class(
      cn(
        "flex flex-col items-center justify-center gap-2 rounded-canvas border border-dashed border-control " +
          "bg-surface-subtle/60 px-6 py-8 text-center text-[13px] text-ink-secondary " +
          "transition-[border-color,background-color] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
          "data-[drag-over]:border-brand data-[drag-over]:bg-brand-soft/60 " +
          "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        options.class,
      ),
    ),
  );

export const FileDropTrigger = <Msg>(
  h: Html.H<Msg>,
  drop: FileDropParts,
  options: ClassOption & {
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
  } = {},
) =>
  drop.trigger(
    h.button.class(
      buttonVariants({
        variant: options.variant ?? "outline",
        size: options.size ?? "sm",
        class: options.class,
      }),
    ),
  );
