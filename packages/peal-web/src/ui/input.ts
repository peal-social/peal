import { Input as KitInput, type InputElement, type InputProps } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { fieldControlClass } from "#ui/surface";

const base = cn("flex h-8 leading-none", fieldControlClass);

/** Shared Peal styling for native `<input type="file">` controls (merges `text-xs` cleanly via `cn`). */
export const fileInputClass = cn(
  fieldControlClass,
  "block cursor-pointer py-2 text-xs file:mr-2.5 file:rounded-full " +
    "file:bg-surface-control file:text-ink-primary file:border-0 file:px-2.5 file:py-1 file:text-xs file:font-medium",
);

/**
 * Styled wrapper around `effect/ui/kit` `Input`.
 */
export const Input = <Msg, R = never>(
  h: { readonly input: InputElement<Msg> },
  options: {
    readonly props: InputProps;
    readonly class?: string | undefined;
    readonly element?: InputElement<Msg, R> | undefined;
    readonly onUpdate?: ((event: { readonly value: string }) => Msg) | undefined;
  },
): InputElement<Msg, R> =>
  KitInput<Msg, R>(h, {
    element: options.element,
    props: options.props,
    onUpdate: options.onUpdate,
  }).class(cn(base, options.class));
