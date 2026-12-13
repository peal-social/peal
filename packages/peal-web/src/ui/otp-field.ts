import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { type InputElement, OTPField } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { definedAttrs } from "#ui/surface";

export { OTPField };

export type OTPFieldParts = Component.Headless.Parts<typeof OTPField>;

interface ClassOption {
  readonly class?: string | undefined;
}

type DivBuilder<Msg, R = never> = Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">;

type InputBuilder<Msg, R = never> = InputElement<Msg, R>;

export const OTPFieldRoot = <Msg, R = never>(
  h: Html.H<Msg>,
  otp: OTPFieldParts,
  options: ClassOption & {
    readonly element?: DivBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  otp.root(
    (options.element ?? h.div)
      .attrs(definedAttrs({ "aria-label": options.label }))
      .class(cn("inline-flex items-center gap-1.5 data-[disabled]:opacity-50", options.class)),
  );

export const OTPFieldSlot = <Msg, R = never>(
  h: Html.H<Msg>,
  otp: OTPFieldParts,
  options: ClassOption & {
    readonly index: number;
    readonly element?: InputBuilder<Msg, R> | undefined;
  },
) =>
  otp.input({
    index: options.index,
    element: (options.element ?? h.input).class(
      cn(
        "h-9 w-8 rounded-control border border-control bg-canvas text-center font-mono text-sm font-medium " +
          "tabular-nums text-ink-primary transition-[border-color,background-color] duration-[var(--peal-duration-fast)] " +
          "focus-visible:border-brand focus-visible:outline-[1.5px] focus-visible:outline-solid " +
          "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)] " +
          "data-[invalid]:border-danger aria-[invalid=true]:border-danger " +
          "disabled:cursor-not-allowed disabled:opacity-45",
        options.class,
      ),
    ),
  });

export const OTPFieldSeparator = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.span
    .attr("aria-hidden", "true")
    .class(cn("px-0.5 text-xs text-ink-quaternary select-none", options.class))
    .children("-");
