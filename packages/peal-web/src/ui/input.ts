import { Input as KitInput, type InputElement, type InputProps } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { fieldControlClass } from "#ui/surface";

const base = cn("flex h-8 leading-none", fieldControlClass);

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
