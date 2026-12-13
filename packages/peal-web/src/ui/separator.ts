import {
  Separator as KitSeparator,
  type SeparatorElement,
  type SeparatorProps,
} from "effect/ui/kit";
import { cn } from "#lib/cn";

/**
 * `0.5px` hairline divider wrapping `effect/ui/kit` `Separator`.
 */
export const Separator = <Msg, R = never>(
  h: { readonly div: SeparatorElement<Msg> },
  options: {
    readonly orientation?: "horizontal" | "vertical" | undefined;
    readonly class?: string | undefined;
    readonly element?: SeparatorElement<Msg, R> | undefined;
    readonly props?: SeparatorProps | undefined;
  } = {},
): SeparatorElement<Msg, R> => {
  const orientation = options.orientation ?? options.props?.orientation ?? "horizontal";
  return KitSeparator<Msg, R>(h, {
    element: options.element,
    props: { ...options.props, orientation },
  }).class(
    cn(
      "bg-hairline shrink-0",
      orientation === "horizontal" ? "h-[0.5px] w-full" : "h-full w-[0.5px]",
      options.class,
    ),
  );
};
