import { Input as KitInput, type InputElement, type InputProps } from "effect/ui/kit";
import { cn } from "#lib/cn";

const base =
  "flex h-8 w-full min-w-0 rounded-control border border-control bg-canvas px-2.5 " +
  "text-[13px] leading-none text-ink-primary placeholder:text-ink-tertiary " +
  "transition-[border-color,background-color] duration-120 " +
  "focus-visible:border-brand focus-visible:outline-[1.5px] focus-visible:outline-offset-0 " +
  "focus-visible:outline-[var(--peal-focus-ring)] " +
  "disabled:cursor-not-allowed disabled:opacity-50";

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
