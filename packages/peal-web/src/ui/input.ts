import { Input as KitInput, type InputElement, type InputProps } from "effect/ui/kit";
import { cn } from "#lib/cn";

const base =
  "flex h-8 w-full min-w-0 rounded-control border-[0.5px] border-subtle bg-canvas px-2.5 " +
  "text-[13px] leading-none text-ink-primary placeholder:text-ink-quaternary " +
  "transition-[border-color,background-color] duration-120 " +
  "focus-visible:border-brand focus-visible:outline-none " +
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
