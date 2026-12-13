import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { FileDrop } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { buttonVariants, type ButtonSize, type ButtonVariant } from "#ui/button";

export { FileDrop };

export type FileDropParts = Component.Headless.Parts<typeof FileDrop>;

interface ClassOption {
  readonly class?: string | undefined;
}

type DivBuilder<Msg, R = never> = Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">;

type ButtonBuilder<Msg, R = never> = Html.Element<
  Msg,
  R,
  Html.EventsOf<"button">,
  HTMLButtonElement,
  "button"
>;

export const FileDropRoot = <Msg, R = never>(
  h: Html.H<Msg>,
  drop: FileDropParts,
  options: ClassOption & { readonly element?: DivBuilder<Msg, R> | undefined } = {},
) =>
  drop.root(
    (options.element ?? h.div).class(
      cn(
        "rounded-canvas border-control flex flex-col items-center justify-center gap-2 border border-dashed " +
          "bg-surface-subtle/60 text-ink-secondary px-6 py-8 text-center text-[13px] " +
          "transition-[border-color,background-color] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
          "data-[drag-over]:border-brand data-[drag-over]:bg-brand-soft/60 " +
          "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        options.class,
      ),
    ),
  );

export const FileDropTrigger = <Msg, R = never>(
  h: Html.H<Msg>,
  drop: FileDropParts,
  options: ClassOption & {
    readonly element?: ButtonBuilder<Msg, R> | undefined;
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
  } = {},
) =>
  drop.trigger(
    (options.element ?? h.button).class(
      buttonVariants({
        variant: options.variant ?? "outline",
        size: options.size ?? "sm",
        class: options.class,
      }),
    ),
  );
