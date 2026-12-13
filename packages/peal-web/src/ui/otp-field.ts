import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { OTPField as KitOTPField } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type OTPFieldParts = Component.Headless.Parts<typeof KitOTPField>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const OTPFieldRoot = <Msg>(
  h: Html.H<Msg>,
  otp: OTPFieldParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  otp.root(
    h.div
      .attr("aria-label", options.label)
      .class(cn("inline-flex items-center gap-1.5 data-[disabled]:opacity-50", options.class)),
  );

export const OTPFieldSlot = <Msg>(
  h: Html.H<Msg>,
  otp: OTPFieldParts,
  options: ClassOption & { readonly index: number },
) =>
  otp.input({
    index: options.index,
    element: h.input.class(
      cn(
        "h-9 w-8 rounded-control border border-control bg-canvas text-center font-mono text-sm font-medium " +
          "tabular-nums text-ink-primary transition-[border-color,background-color] duration-[var(--peal-duration-fast)] " +
          "focus-visible:border-brand focus-visible:outline-[1.5px] focus-visible:outline-offset-0 " +
          "focus-visible:outline-[var(--peal-focus-ring)] " +
          "data-[invalid]:border-danger disabled:cursor-not-allowed disabled:opacity-45",
        options.class,
      ),
    ),
  });

export const OTPFieldSeparator = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.span
    .attr("aria-hidden", "true")
    .class(cn("px-0.5 text-xs text-ink-quaternary select-none", options.class))
    .children("-");
