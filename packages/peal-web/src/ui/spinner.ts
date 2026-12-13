import type { Html } from "effect/ui/html";
import { Loader2 } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";

const spinnerSizes = {
  xs: "size-3",
  sm: "size-3.5",
  md: "size-4",
  lg: "size-5",
} as const;

export type SpinnerSize = keyof typeof spinnerSizes;

export const Spinner = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly size?: SpinnerSize | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) => {
  const label = options.label ?? "Loading";
  return h.span
    .attr("role", "status")
    .class(cn("text-ink-tertiary inline-flex items-center justify-center", options.class))
    .children(
      icon(h, Loader2, {
        class: cn("animate-spin", spinnerSizes[options.size ?? "md"]),
      }),
      h.span.class("sr-only").children(label),
    );
};
